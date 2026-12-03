# MATLAB 工作追踪方案

## 背景

MATLAB 的窗口标题格式为 `myfile.m - MATLAB R2024a`，只有文件名，没有完整路径或工作目录信息。由于 MATLAB 用户经常在多个文件间快速切换，直接用 x-win 追踪每个文件切换会产生大量噪音数据。

## 方案：MATLAB 主动上报 + Shion 读取

### 原理

1. 用户在 MATLAB 的 `startup.m` 中添加追踪脚本
2. 脚本使用后台 Timer 定期检查状态
3. 只在 pwd 或当前文件变化时写入状态文件
4. Shion 定期读取状态文件获取 MATLAB 工作信息

### MATLAB 端脚本

将以下代码添加到 `Documents/MATLAB/startup.m`：

```matlab
% ============================================
% Shion MATLAB Tracker
% 添加到 Documents/MATLAB/startup.m 以启用工作追踪
% ============================================

function startShionTracking()
    % 检查是否已存在追踪器
    existingTimer = timerfind('Tag', 'ShionTracker');
    if ~isempty(existingTimer)
        stop(existingTimer);
        delete(existingTimer);
    end
    
    % 创建后台定时器，每5秒检查一次
    t = timer('Period', 5, ...
        'ExecutionMode', 'fixedRate', ...
        'TimerFcn', @shionReportStatus, ...
        'ErrorFcn', @(~,~) [], ...
        'Tag', 'ShionTracker');
    start(t);
    
    % 注册清理函数（MATLAB 正常退出时调用）
    cleanupObj = onCleanup(@() shionCleanupOnExit());
    assignin('base', 'shionCleanupHandle', cleanupObj);
end

function shionReportStatus(~, ~)
    persistent lastPwd lastFile lastWrite
    
    try
        % 获取当前状态
        currentPwd = pwd;
        doc = matlab.desktop.editor.getActive;
        currentFile = '';
        if ~isempty(doc)
            currentFile = doc.Filename;
        end
        
        % 当前时间戳（秒）
        now_ts = round(posixtime(datetime('now')));
        
        % 判断是否需要写入：
        % 1. pwd 变化
        % 2. 当前文件变化
        % 3. 超过 60 秒没写入（心跳，让 Shion 知道 MATLAB 还活着）
        needWrite = ~strcmp(currentPwd, lastPwd) || ...
                    ~strcmp(currentFile, lastFile) || ...
                    isempty(lastWrite) || ...
                    (now_ts - lastWrite > 60);
        
        if needWrite
            lastPwd = currentPwd;
            lastFile = currentFile;
            lastWrite = now_ts;
            
            % 使用 PID 区分多个 MATLAB 实例
            pid = feature('getpid');
            statusDir = fullfile(getenv('APPDATA'), 'hanaTsuk1.shion.dev');
            
            % 确保目录存在
            if ~exist(statusDir, 'dir')
                mkdir(statusDir);
            end
            
            % 构建状态数据
            data = struct(...
                'timestamp', now_ts, ...
                'pid', pid, ...
                'pwd', currentPwd, ...
                'file', currentFile ...
            );
            
            % 写入临时文件再重命名（原子操作）
            filename = fullfile(statusDir, sprintf('matlab-%d.status', pid));
            tempFile = fullfile(statusDir, sprintf('matlab-%d.status.tmp', pid));
            
            fid = fopen(tempFile, 'w');
            if fid ~= -1
                fwrite(fid, jsonencode(data));
                fclose(fid);
                % 重命名（原子操作）
                movefile(tempFile, filename, 'f');
            end
        end
    catch
        % 静默失败，不影响用户正常使用
    end
end

function shionCleanupOnExit()
    % MATLAB 关闭时删除状态文件
    try
        pid = feature('getpid');
        statusDir = fullfile(getenv('APPDATA'), 'hanaTsuk1.shion.dev');
        filename = fullfile(statusDir, sprintf('matlab-%d.status', pid));
        if exist(filename, 'file')
            delete(filename);
        end
    catch
    end
end

% 自动启动追踪
startShionTracking();
disp('Shion MATLAB Tracker 已启动');
```

### 状态文件格式

位置：`%APPDATA%/hanaTsuk1.shion.dev/matlab-{PID}.status`

```json
{
  "timestamp": 1733234567,
  "pid": 12345,
  "pwd": "C:\\Projects\\MyResearch",
  "file": "C:\\Projects\\MyResearch\\analysis.m"
}
```

### Shion 端读取逻辑

Shion 需要实现以下逻辑：

1. **定期扫描**：每 10 秒扫描 `%APPDATA%/hanaTsuk1.shion.dev/matlab-*.status` 文件
2. **超时检测**：如果文件的 timestamp 超过 120 秒未更新，认为该 MATLAB 已关闭，删除文件
3. **关联 Activity**：根据 x-win 获取的 MATLAB 进程 PID，找到对应的状态文件，获取 pwd 和 file 信息

### 优势

| 特性 | 说明 |
|------|------|
| 低性能开销 | 只在变化时写入，不变则不写 |
| 多实例支持 | 用 PID 区分不同 MATLAB 实例 |
| 异步非阻塞 | Timer 在后台运行，不影响用户 |
| 自动清理 | MATLAB 关闭时删除状态文件 |
| 心跳机制 | 60 秒无变化也写入，让 Shion 知道还活着 |
| 原子写入 | 使用临时文件+重命名，避免读取到不完整数据 |
| JSON 安全 | 使用 jsonencode() 函数，正确处理特殊字符 |

### 限制

1. 需要用户手动配置 `startup.m`
2. 如果 MATLAB 异常崩溃，状态文件可能残留（Shion 通过超时检测处理）
3. 需要用户允许 Shion 读取 APPDATA 目录

---

## 实现状态

### MATLAB 端
- [x] 追踪脚本设计完成
- [x] 修复路径不一致问题
- [x] 使用 jsonencode() 安全序列化
- [x] 使用 onCleanup 改进退出清理
- [x] 使用临时文件+重命名实现原子写入

### Shion 端
- [x] 实现状态文件扫描逻辑 (`scan_matlab_status`)
- [x] 实现 PID 关联 (`get_matlab_status_by_pid`)
- [x] 实现超时清理
- [x] UI 配置：是否启用 MATLAB 追踪
- [x] 提供一键复制 startup.m 脚本功能

---

## 备选方案

### 方案 B: MATLAB Engine API (更复杂)

通过 Python 的 `matlab.engine` 包连接到共享的 MATLAB 会话：

```python
import matlab.engine

# MATLAB 端先执行: matlab.engine.shareEngine
eng = matlab.engine.connect_matlab()
pwd = eng.pwd()
```

**优点**：不需要写文件
**缺点**：需要安装 matlabengine Python 包，配置更复杂

---

*文档版本: 2025-01-10*
