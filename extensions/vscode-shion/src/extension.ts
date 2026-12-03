import * as vscode from 'vscode';
import * as https from 'https';
import * as http from 'http';

interface ShionConfig {
  serverPort: number;
  trackInterval: number;
  enabled: boolean;
  vscodePath: string;
  localServerPort: number;  // VSCode 本地服务器端口
}

interface AuthResponse {
  success: boolean;
  data: {
    token: string;
  };
}

// 当前工作区信息接口
interface WorkspaceInfo {
  workspace: string;           // 工作区名称
  workspacePath: string;       // 工作区路径
  activeFile: string | null;   // 当前活动文件（相对路径）
  activeFilePath: string | null; // 当前活动文件（完整路径）
  openFiles: string[];         // 所有打开的文件
}

class ShionTracker {
  private token: string | null = null;
  private statusBarItem: vscode.StatusBarItem;
  private trackingInterval: NodeJS.Timeout | null = null;
  private lastWorkspace: string = '';
  private lastSentTime: number = 0;  // 上次发送时间
  private context: vscode.ExtensionContext;
  private localServer: http.Server | null = null;  // 本地 HTTP 服务器
  private focusDisposable: vscode.Disposable | null = null;  // 窗口焦点监听器

  constructor(context: vscode.ExtensionContext) {
    this.context = context;
    
    // 创建状态栏项
    this.statusBarItem = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    );
    this.statusBarItem.command = 'shion-tracker.showStatus';
    this.updateStatusBar('disconnected');
    this.statusBarItem.show();
    
    // 从存储中恢复 token
    this.token = context.globalState.get<string>('shionToken') || null;
    
    // 启动本地服务器（供 Shion 查询）
    this.startLocalServer();
    
    // 监听窗口焦点变化
    this.startFocusTracking();
    
    if (this.token) {
      this.startTracking();
    }
  }

  // 监听窗口焦点变化，获得焦点时主动推送工作区信息到 Shion
  private startFocusTracking(): void {
    // 监听窗口状态变化
    this.focusDisposable = vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) {
        // 窗口获得焦点，立即推送工作区信息
        console.log('Shion: Window focused, pushing workspace info...');
        this.pushWorkspaceInfo();
      }
    });

    // 初始化时如果窗口有焦点也推送一次
    if (vscode.window.state.focused) {
      this.pushWorkspaceInfo();
    }
  }

  // 主动推送工作区信息到 Shion
  private pushWorkspaceInfo(): void {
    const config = this.getConfig();
    const info = this.getWorkspaceInfo();
    
    // 向 Shion 的本地服务器推送工作区信息
    const postData = JSON.stringify({
      type: 'workspace_focus',
      data: info,
    });

    const req = http.request({
      hostname: 'localhost',
      port: config.serverPort,
      path: '/api/vscode/focus',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
      },
    }, (res) => {
      let body = '';
      res.on('data', (chunk) => body += chunk);
      res.on('end', () => {
        if (res.statusCode === 200) {
          console.log('Shion: Workspace info pushed successfully');
        } else {
          console.log('Shion: Push response:', res.statusCode, body);
        }
      });
    });

    req.on('error', (e) => {
      // Shion 可能没有运行，静默失败
      console.log('Shion: Push failed (Shion may not be running):', e.message);
    });

    req.write(postData);
    req.end();
  }

  // 启动本地 HTTP 服务器，供 Shion 主动查询工作区信息
  private startLocalServer(): void {
    const config = this.getConfig();
    const port = config.localServerPort;

    this.localServer = http.createServer((req, res) => {
      // 设置 CORS 头
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Content-Type', 'application/json');

      if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
      }

      if (req.url === '/workspace' && req.method === 'GET') {
        const info = this.getWorkspaceInfo();
        res.writeHead(200);
        res.end(JSON.stringify({ success: true, data: info }));
      } else if (req.url === '/health' && req.method === 'GET') {
        res.writeHead(200);
        res.end(JSON.stringify({ success: true, status: 'running' }));
      } else {
        res.writeHead(404);
        res.end(JSON.stringify({ success: false, error: 'Not found' }));
      }
    });

    this.localServer.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        console.log(`Shion: Port ${port} is in use, trying next port...`);
        // 尝试下一个端口
        this.localServer?.close();
        this.localServer = http.createServer((req, res) => {
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Content-Type', 'application/json');
          
          if (req.url === '/workspace' && req.method === 'GET') {
            const info = this.getWorkspaceInfo();
            res.writeHead(200);
            res.end(JSON.stringify({ success: true, data: info }));
          } else {
            res.writeHead(404);
            res.end(JSON.stringify({ success: false, error: 'Not found' }));
          }
        });
        this.localServer.listen(port + 1, 'localhost');
        console.log(`Shion: Local server started on port ${port + 1}`);
      } else {
        console.error('Shion: Local server error:', err);
      }
    });

    this.localServer.listen(port, 'localhost', () => {
      console.log(`Shion: Local server started on port ${port}`);
    });
  }

  // 获取当前工作区信息
  private getWorkspaceInfo(): WorkspaceInfo {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    const activeEditor = vscode.window.activeTextEditor;
    
    let workspace = 'Unknown';
    let workspacePath = '';
    let activeFile: string | null = null;
    let activeFilePath: string | null = null;
    
    if (workspaceFolders && workspaceFolders.length > 0) {
      workspace = workspaceFolders[0].name;
      workspacePath = workspaceFolders[0].uri.fsPath;
    }
    
    if (activeEditor) {
      activeFilePath = activeEditor.document.fileName;
      activeFile = vscode.workspace.asRelativePath(activeEditor.document.uri);
    }
    
    // 获取所有打开的文件
    const openFiles = vscode.window.tabGroups.all
      .flatMap(group => group.tabs)
      .filter(tab => tab.input instanceof vscode.TabInputText)
      .map(tab => {
        const input = tab.input as vscode.TabInputText;
        return vscode.workspace.asRelativePath(input.uri);
      });
    
    return {
      workspace,
      workspacePath,
      activeFile,
      activeFilePath,
      openFiles,
    };
  }

  private getConfig(): ShionConfig {
    const config = vscode.workspace.getConfiguration('shion-tracker');
    return {
      serverPort: config.get<number>('serverPort') || 15785,
      trackInterval: config.get<number>('trackInterval') || 30,
      enabled: config.get<boolean>('enabled') ?? true,
      vscodePath: config.get<string>('vscodePath') || '',
      localServerPort: config.get<number>('localServerPort') || 15786,
    };
  }

  private updateStatusBar(status: 'connected' | 'disconnected' | 'tracking') {
    switch (status) {
      case 'connected':
        this.statusBarItem.text = '$(pulse) Shion';
        this.statusBarItem.tooltip = 'Shion Tracker: Connected';
        this.statusBarItem.backgroundColor = undefined;
        break;
      case 'tracking':
        this.statusBarItem.text = '$(sync~spin) Shion';
        this.statusBarItem.tooltip = 'Shion Tracker: Sending...';
        break;
      case 'disconnected':
        this.statusBarItem.text = '$(debug-disconnect) Shion';
        this.statusBarItem.tooltip = 'Shion Tracker: Disconnected - Click to authenticate';
        this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        break;
    }
  }

  async authenticate(): Promise<void> {
    const config = this.getConfig();
    
    // 直接使用配置的路径（有默认值），不再依赖 process.execPath
    let vscodePath = config.vscodePath;
    
    // 如果配置为空，尝试自动检测
    if (!vscodePath) {
      if (process.platform === 'win32') {
        const fs = require('fs');
        const possiblePaths = [
          'D:\\Software\\Microsoft VS Code\\Code.exe',
          'C:\\Program Files\\Microsoft VS Code\\Code.exe',
          'C:\\Users\\' + process.env.USERNAME + '\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe',
          process.env.VSCODE_PORTABLE,
        ].filter(Boolean) as string[];
        
        for (const path of possiblePaths) {
          try {
            if (fs.existsSync(path)) {
              vscodePath = path;
              break;
            }
          } catch {}
        }
      }
      
      // 最后的回退
      if (!vscodePath) {
        vscodePath = process.execPath;
      }
    }
    
    // 显示路径以便调试
    console.log('Shion: Authenticating with path:', vscodePath);
    console.log('Shion: Server port:', config.serverPort);
    
    try {
      const response = await this.request<AuthResponse>('POST', '/api/auth', {
        path: vscodePath,
      });

      console.log('Shion: Auth response:', JSON.stringify(response));

      if (response.success && response.data?.token) {
        this.token = response.data.token;
        await this.context.globalState.update('shionToken', this.token);
        this.updateStatusBar('connected');
        this.startTracking();
        vscode.window.showInformationMessage('Shion: Authentication successful!');
      } else {
        throw new Error('Authentication failed - no token received');
      }
    } catch (error: any) {
      const errorMsg = error.message || 'Unknown error';
      console.error('Shion: Auth error details:', error);
      vscode.window.showErrorMessage(
        `Shion: Auth failed. Path: ${vscodePath}\nError: ${errorMsg}\n\nMake sure VSCode is tracked in Shion's Program list.`
      );
    }
  }

  private startTracking(): void {
    if (this.trackingInterval) {
      clearInterval(this.trackingInterval);
    }

    const config = this.getConfig();
    if (!config.enabled) {
      return;
    }

    // 文件保存追踪已禁用 - Shion 会主动查询工作区信息
    // 保留代码以便将来可能需要恢复
    // vscode.workspace.onDidSaveTextDocument((document) => {
    //   this.sendFileActivity(document, 'save');
    // });

    // vscode.workspace.onDidCreateFiles((event) => {
    //   for (const file of event.files) {
    //     this.sendFileActivityByUri(file, 'create');
    //   }
    // });

    this.updateStatusBar('connected');
  }

  private async sendFileActivity(document: vscode.TextDocument, action: 'save' | 'create'): Promise<void> {
    if (!this.token) {
      return;
    }

    const config = this.getConfig();
    if (!config.enabled) {
      return;
    }

    // 获取文件信息
    const fileName = document.fileName;
    const relativePath = vscode.workspace.asRelativePath(document.uri);
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
    const workspaceName = workspaceFolder?.name || 'Unknown';

    // 跳过非工作区文件和一些特殊文件
    if (!workspaceFolder || fileName.includes('node_modules') || fileName.includes('.git')) {
      return;
    }

    try {
      this.updateStatusBar('tracking');
      
      const remarkData = {
        title: `${workspaceName}`,           // 工作区名称
        desc: relativePath,                   // 相对路径作为描述
        arg: fileName,                        // 完整路径，方便点击打开
        time: Date.now(),
      };
      
      console.log(`Shion: File ${action}:`, remarkData);
      
      const response = await this.request('POST', '/api/remark/create', remarkData);
      console.log('Shion: Response:', JSON.stringify(response));
      
      this.updateStatusBar('connected');
    } catch (error: any) {
      console.error('Shion tracking error:', error);
      if (error.message?.includes('401') || error.message?.includes('Unauthorized')) {
        this.token = null;
        await this.context.globalState.update('shionToken', null);
        this.updateStatusBar('disconnected');
      }
    }
  }

  private async sendFileActivityByUri(uri: vscode.Uri, action: 'save' | 'create'): Promise<void> {
    try {
      const document = await vscode.workspace.openTextDocument(uri);
      await this.sendFileActivity(document, action);
    } catch {
      // 忽略无法打开的文件
    }
  }

  private request<T = any>(method: string, path: string, data?: any): Promise<T> {
    const config = this.getConfig();
    
    return new Promise((resolve, reject) => {
      const postData = data ? JSON.stringify(data) : '';
      
      const options: http.RequestOptions = {
        hostname: 'localhost',
        port: config.serverPort,
        path: path,
        method: method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
          ...(this.token ? { 'Authorization': `Bearer ${this.token}` } : {}),
        },
      };

      const req = http.request(options, (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            const json = JSON.parse(body);
            if (res.statusCode === 200) {
              resolve(json);
            } else {
              reject(new Error(`HTTP ${res.statusCode}: ${json.msg || body}`));
            }
          } catch {
            reject(new Error(`Invalid response: ${body}`));
          }
        });
      });

      req.on('error', (e) => {
        reject(new Error(`Request failed: ${e.message}`));
      });

      req.write(postData);
      req.end();
    });
  }

  showStatus(): void {
    const status = this.token ? 'Connected' : 'Disconnected';
    const config = this.getConfig();
    
    vscode.window.showInformationMessage(
      `Shion Tracker Status: ${status}\n` +
      `Server Port: ${config.serverPort}\n` +
      `Track Interval: ${config.trackInterval}s\n` +
      `Enabled: ${config.enabled}`
    );
  }

  dispose(): void {
    if (this.trackingInterval) {
      clearInterval(this.trackingInterval);
    }
    // 清理焦点监听器
    if (this.focusDisposable) {
      this.focusDisposable.dispose();
      this.focusDisposable = null;
    }
    // 关闭本地服务器
    if (this.localServer) {
      this.localServer.close();
      this.localServer = null;
    }
    this.statusBarItem.dispose();
  }
}

let tracker: ShionTracker | null = null;

export function activate(context: vscode.ExtensionContext) {
  console.log('Shion Tracker is now active!');

  tracker = new ShionTracker(context);

  // 注册命令
  context.subscriptions.push(
    vscode.commands.registerCommand('shion-tracker.authenticate', () => {
      tracker?.authenticate();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('shion-tracker.showStatus', () => {
      tracker?.showStatus();
    })
  );
}

export function deactivate() {
  tracker?.dispose();
  tracker = null;
}
