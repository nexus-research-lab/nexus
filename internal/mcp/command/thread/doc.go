// Package thread 定义常驻线程的模型工具：主窗口与项目协调者用一级 start_thread 开线程、一级 message_thread 续用线程，经 nexus.command 列出与收尾线程；线程改自己的标题、给协调者捎话、给有依赖的线程发消息、收尾自己。
package thread
