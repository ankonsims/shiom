# Shion VS Code Extension

这是一个 VS Code 扩展，用于追踪你在 VS Code 中的编码活动并发送到 Shion。

## 功能

- 追踪当前打开的工作区和文件
- 在切换文件或保存文件时自动发送数据到 Shion
- 状态栏显示连接状态

## 安装

### 前置条件

1. 确保 Shion 正在运行
2. 在 Shion 的程序列表中添加 VS Code（路径为 VS Code 的可执行文件路径）

### 构建扩展

```bash
cd extensions/vscode-shion
npm install
npm run compile
```

### 打包扩展

```bash
npm run package
```

这将生成一个 `.vsix` 文件，可以在 VS Code 中安装。

### 安装 .vsix 文件

1. 打开 VS Code
2. 按 `Ctrl+Shift+P` 打开命令面板
3. 输入 `Extensions: Install from VSIX...`
4. 选择生成的 `.vsix` 文件

## 使用

1. 安装扩展后，状态栏会显示 Shion 图标
2. 首次使用时，点击状态栏图标或运行命令 `Shion: Authenticate` 进行认证
3. 认证成功后，扩展会自动追踪你的编码活动

## 配置

在 VS Code 设置中可以配置以下选项：

| 配置项 | 默认值 | 描述 |
|--------|--------|------|
| `shion-tracker.serverPort` | 15785 | Shion 服务器端口 |
| `shion-tracker.trackInterval` | 30 | 发送数据的间隔（秒） |
| `shion-tracker.enabled` | true | 启用/禁用追踪 |

## 工作原理

1. 扩展使用 VS Code 的可执行路径向 Shion 的 `/auth` API 进行认证
2. 认证成功后获取 JWT token
3. 使用 token 定期向 `/remark/create` API 发送当前工作区和文件信息
4. 这些信息会在 Shion 的时间线中显示为 Remark（备注标记）

## 数据格式

发送的数据包含：
- `title`: 工作区名称
- `desc`: 相对文件路径
- `arg`: 完整文件路径（可用于从 Shion 打开文件）
- `time`: 时间戳

## 故障排除

### 认证失败

确保：
1. Shion 正在运行
2. VS Code 已添加到 Shion 的程序列表中（监控 -> 程序 -> 添加 VS Code）

### 数据未显示

1. 检查 Shion 的时间线页面
2. Remark 会以图钉标记的形式显示
3. 确保选择了正确的日期

## 开发

### 调试

1. 按 `F5` 启动扩展开发主机
2. 在新窗口中测试扩展

### 修改代码

1. 修改 `src/extension.ts`
2. 运行 `npm run compile`
3. 重新加载扩展
