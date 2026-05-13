# 图片提示词反推 Chrome 插件

Chrome Manifest V3 扩展。用户在网页图片上右键选择“反推图片提示词”，扩展把图片信息发送到服务端代理，服务端调用视觉模型并返回通用 prompt 和 JSON prompt。

## 目录

- `extension/`：Chrome 扩展源码，可直接加载为已解压扩展。
- `server/`：本地服务端代理示例，不把模型 API Key 放进扩展。
- `privacy.md`：Chrome Web Store 隐私说明草案。

## 本地运行

1. 启动服务端代理。Google Gemini 用这个命令：

```bash
AI_PROVIDER=gemini GEMINI_API_KEY=你的Gemini密钥 npm start
```

OpenAI 用这个命令：

```bash
OPENAI_API_KEY=你的密钥 npm start
```

默认监听 `http://localhost:8787`。

2. 安装扩展：

- 打开 `chrome://extensions`
- 开启“开发者模式”
- 点击“加载已解压的扩展程序”
- 选择本项目的 `extension/` 目录

3. 使用：

- 在网页图片上右键
- 点击“反推图片提示词”
- 打开扩展 popup 查看结果、复制结果或查看历史

## 配置

扩展 popup 底部可以修改代理地址。默认值：

```text
http://localhost:8787/api/reverse-prompt
```

## 小白版详细配置步骤

### 第 1 步：准备 Gemini API Key

1. 打开 Google AI Studio，创建或复制你的 Gemini API Key。
2. API Key 只放在服务端，不要填到 Chrome 扩展代码里，也不要发给别人。
3. 这个项目使用 Gemini 时读取的变量名固定叫 `GEMINI_API_KEY`。
4. 同时要设置 `AI_PROVIDER=gemini`，告诉服务端使用 Gemini。

### 第 2 步：打开终端并进入项目目录

macOS 上可以打开“终端”，然后执行：

```bash
cd /Users/kc/Documents/Codex/2026-05-06/josn
```

确认你已经在正确目录：

```bash
pwd
```

看到下面这个路径就对了：

```text
/Users/kc/Documents/Codex/2026-05-06/josn
```

### 第 3 步：启动服务端代理

方式 A：直接用命令启动。

```bash
AI_PROVIDER=gemini GEMINI_API_KEY="你的真实 Gemini API Key" npm start
```

启动成功会看到：

```text
Reverse prompt proxy listening on http://localhost:8787
```

这个终端窗口要保持开着。关闭窗口后，插件就连不上本地服务端了。

方式 B：用一键启动脚本。

macOS 用户可以编辑 `start-mac.command`，把里面的：

```text
your_gemini_api_key_here
```

替换成你的真实 Gemini API Key，然后双击运行。

如果 macOS 提示没有执行权限，先在终端执行一次：

```bash
chmod +x start-mac.command
```

Windows 用户可以编辑 `start-windows.bat`，把里面的：

```text
your_gemini_api_key_here
```

替换成你的真实 Gemini API Key，然后双击运行。

### 第 4 步：检查服务端是否正常

再打开一个新的终端窗口，执行：

```bash
curl http://localhost:8787/health
```

如果返回下面内容，说明服务端正常：

```json
{"ok":true}
```

如果提示连接失败，通常是第 3 步的服务端没有启动，或者终端窗口被关掉了。

### 第 5 步：安装 Chrome 扩展

1. 打开 Chrome。
2. 地址栏输入 `chrome://extensions`。
3. 打开右上角“开发者模式”。
4. 点击“加载已解压的扩展程序”。
5. 选择这个文件夹：

```text
/Users/kc/Documents/Codex/2026-05-06/josn/extension
```

6. Chrome 扩展列表里出现“图片提示词反推”就安装成功了。

### 第 6 步：确认 popup 里的代理地址

点击 Chrome 右上角扩展图标，打开“图片提示词反推”。

底部“服务端代理”保持默认：

```text
http://localhost:8787/api/reverse-prompt
```

如果你没有改服务端端口，就不需要修改这里。

### 第 7 步：开始使用

1. 打开一个有图片的网页。
2. 在图片上点击鼠标右键。
3. 选择“反推图片提示词”。
4. 再点击 Chrome 右上角扩展图标。
5. 查看“通用版”和“JSON 版”结果。
6. 点击“复制”按钮复制提示词。

### 常见问题

#### 右键菜单没有出现

- 确认你是在图片本身上右键，不是在网页空白处右键。
- 确认扩展已经安装并启用。
- 在 `chrome://extensions` 里点击刷新图标，重新加载扩展。

#### 显示“无法连接服务端代理”

- 确认第 3 步的终端窗口还开着。
- 确认 popup 里的代理地址是：

```text
http://localhost:8787/api/reverse-prompt
```

#### 显示“服务端未配置 GEMINI_API_KEY”

说明启动服务端时没有带 `GEMINI_API_KEY`。停止服务端后重新执行：

```bash
AI_PROVIDER=gemini GEMINI_API_KEY="你的真实 Gemini API Key" npm start
```

#### 显示“图片无法访问”

有些网站会阻止服务端读取图片。可以先换一张普通网页图片测试，例如公开图片、博客图片、新闻图片。

#### 图片过大

默认最大图片大小约 6MB。要临时放大到 10MB，可以这样启动：

```bash
AI_PROVIDER=gemini GEMINI_API_KEY="你的真实 Gemini API Key" MAX_IMAGE_BYTES=10485760 npm start
```

### 可选：用 `.env.example` 记录配置

项目里有 `.env.example`，它只是模板，不会自动生效。为了避免每次输入很长的命令，可以后续加 dotenv 支持；当前版本保持无依赖，所以推荐先用命令行环境变量启动。

如果发布到 Chrome Web Store，建议将 `extension/manifest.json` 里的 `host_permissions` 改成你的生产代理域名，例如：

```json
["https://api.example.com/*"]
```

## 服务端环境变量

- `AI_PROVIDER`：可选，`gemini` 或 `openai`，默认 `openai`。
- `GEMINI_API_KEY`：使用 Gemini 时必填。
- `GEMINI_MODEL`：可选，默认 `gemini-2.5-flash`。
- `OPENAI_API_KEY`：使用 OpenAI 时必填。
- `OPENAI_MODEL`：可选，默认 `gpt-4.1-mini`。
- `PORT`：可选，默认 `8787`。
- `ALLOWED_ORIGINS`：可选，逗号分隔的允许来源。未设置时允许 Chrome 扩展来源和本地调试来源。
- `MAX_IMAGE_BYTES`：可选，默认 `6291456`。
- `RATE_LIMIT_PER_MINUTE`：可选，默认 `20`。

## 安全边界

- 扩展端不保存、不传输模型 API Key。
- 服务端会限制图片大小、图片类型和每分钟请求数。
- 服务端抓取远程图片时会拒绝内网地址，降低 SSRF 风险。
- 历史记录只保存在 `chrome.storage.local`，默认最多 20 条。

## Render 部署排错

### `Could not read package.json`

如果 Render 日志里出现：

```text
npm error enoent Could not read package.json
```

说明 Render 在仓库根目录没有找到 `package.json`。正确的 GitHub 仓库根目录应该直接包含这些文件：

```text
package.json
render.yaml
README.md
server/server.js
extension/manifest.json
```

常见修复方式：

1. 打开 GitHub 仓库，确认首页文件列表能直接看到 `package.json`。
2. 如果 `package.json` 在某个子文件夹里，Render 的 `Root Directory` 要填那个子文件夹名。
3. 如果 GitHub 仓库里没有 `package.json`，把本项目所有文件重新上传到仓库根目录。
4. 回到 Render，点击 `Manual Deploy` -> `Deploy latest commit`。

本项目已提供 `render.yaml`，上传到 GitHub 后，Render 可以按这个文件识别 Node 服务的构建和启动命令。
