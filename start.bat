@echo off
chcp 65001 >nul
title 点菜系统
cd /d "%~dp0"

if "%PORT%"=="" set PORT=3000

where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js。
  echo 请先安装 Node.js LTS 版本：https://nodejs.org/
  echo 安装完成后重新双击本文件。
  pause
  exit /b 1
)

echo 正在启动点菜系统，端口：%PORT%
echo 启动后会在控制台显示局域网访问地址。
echo 关闭窗口或按 Ctrl+C 可停止服务。
echo.

start "" "http://localhost:%PORT%"
node server.js

echo.
echo 服务已停止。
pause
