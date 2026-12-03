@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title 句间 - 本地服务器

where node.exe >nul 2>&1
if errorlevel 1 goto missing_node
where npm.cmd >nul 2>&1
if errorlevel 1 goto missing_node

if exist "node_modules\vite\bin\vite.js" goto launch
echo.
echo [句间] 首次启动，正在安装项目依赖，请稍候……
call npm.cmd ci
if errorlevel 1 goto install_failed

:launch
echo.
echo [句间] 正在启动本地服务器，随后自动打开默认浏览器。
echo [句间] 固定地址：http://127.0.0.1:5173/
echo [句间] 使用期间请保留此窗口；关闭窗口即可停止服务器。
echo [句间] 如果服务器已经运行，请直接回到浏览器，不必重复启动。
echo.
call npm.cmd run start
if errorlevel 1 goto start_failed
exit /b 0

:missing_node
echo.
echo [句间] 未找到 Node.js 或 npm。
echo 请安装 Node.js 22.12+ 或 24 LTS，再重新双击 start.cmd。
goto failed

:install_failed
echo.
echo [句间] 依赖安装失败。请检查网络，并查看上方错误信息后重试。
goto failed

:start_failed
echo.
echo [句间] 服务器未能启动，请查看上方的具体错误。
echo 如果提示 5173 端口被占用，请检查是否已经打开了另一个句间启动窗口。
echo 请勿随意关闭不认识的程序。为保护本机笔记的固定地址，不会自动切换端口。
goto failed

:failed
echo.
pause
exit /b 1
