# Paper Reader Connector

一个最小可用的 Chrome Manifest V3 插件，用来在 arXiv 页面把论文发送到本地 `Paper Reader`。

## 安装

1. 启动本地应用，默认地址是 `http://127.0.0.1:8765`
2. 打开 Chrome 的 `chrome://extensions`
3. 打开“开发者模式”
4. 选择“加载已解压的扩展程序”
5. 选择本目录 `chrome-extension/`

## 使用

1. 打开任意 arXiv 摘要页，例如 `https://arxiv.org/abs/2301.00001`
2. 页面右上角会出现 `Save to Paper Reader` 浮动按钮
3. 如有需要，先选择目标 `Collection`
4. 点击按钮即可入库
5. 如需修改后端地址，点击工具栏里的 `Paper Reader Connector`，在弹窗里修改 `Backend URL`

插件会调用：

- `POST /api/papers`
- `GET /api/jobs/{id}`

后端负责解析 arXiv ID、去重、抓取元数据并完成入库。

## 当前范围

- 在 `arxiv.org/abs/*` 页面内直接显示保存按钮
- 弹窗方式仍支持 `arxiv.org/abs/*` 和 `arxiv.org/pdf/*`
- 支持在插件里选择导入目标 collection
- 默认连接 `127.0.0.1:8765`
- 展示入库成功、已存在、失败三种状态
- Chrome 内置 PDF 页面不保证能稳定注入页面按钮，因此 PDF 页以工具栏弹窗为主

## 后续可扩展

- 保存时选择 collection 或 tag
- 检测当前文章是否已入库
- 把按钮从浮动卡片改成嵌入 arXiv 页面主信息区
