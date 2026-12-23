# 科研配色器 · Scientific Palette Studio

按科研数据关系选择、检查和导出配色。支持 28 种图型预览、实验数据导入、灰度与色觉模拟、组色复用，并可导出 SVG、CSV、JSON、ASE、绘图软件代码及论文配色包。

发布地址：<https://xiaopeng66.github.io/scientific-color-palette-tool/>

## 使用与隐私

- 配色运算、实验表解析、保存与导出均在打开网页的浏览器中完成，不上传到项目服务器。
- 每位访问者的数据保存在其自己的浏览器中；换浏览器或更换协议、域名、端口会使用另一份库，清理站点数据会删除本地记录。同源的不同路径共享存储。重要方案可在「我的配色」中备份和恢复。
- 网站首次载入及打开外部来源链接需要网络。导出文件下载到访问者自己的设备。
- 不含用户账号、配色云同步或实验数据服务器存储。仅正式站在线版记录访问统计，详见[访问统计与隐私](docs/scientific-color-palette/user-guide.md#隐私和发布)。单文件版不含统计脚本。

## 开发

使用 Node.js `^22.22.2 || ^24.15.0 || >=26.0.0` 和 npm。自动部署使用 Node.js 26。

```powershell
npm ci
npm test
npm run build
npm run preview -- --host 127.0.0.1 --port 4174 --strictPort
```

GitHub Actions 自动构建和发布 GitHub Pages。仓库路径通过 `PAGES_BASE_PATH=/scientific-color-palette-tool/` 注入；站点产物写入 `dist/`。

`npm run build` 同时生成可下载的自包含单文件 `dist/standalone/index.html`。

## 维护

- 完整功能与导出说明：[使用指南](docs/scientific-color-palette/user-guide.md)
- 色板来源和许可证：[来源清单](public/palette-sources.txt)
- 第三方组件许可：[D3 scale chromatic 许可](docs/third-party/d3-scale-chromatic-3.1.1-LICENSE.txt)
- 发布流程：`.github/workflows/pages.yml`

网站发布内容不包含访问者上传的实验表或浏览器配色库。历史审计证据与本机临时资料保留在本地，不随源码提交。
