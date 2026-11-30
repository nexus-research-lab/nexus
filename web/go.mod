// 隔离模块边界：让仓库根 Go 模块的 ./... 不扫描 web/ 与 node_modules 中的第三方 .go 文件。
module github.com/nexus-research-lab/nexus/web

go 1.26.2
