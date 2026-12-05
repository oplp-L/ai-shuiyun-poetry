@echo off
chcp 65001 >nul
title AI 水韵诗笺 - 启动器
cd /d "%~dp0"

echo ================================================
echo   AI 水韵诗笺
echo   正在选择启动方式...
echo ================================================
echo.
echo   [1] 正常启动（在线模式，需要已填好 config.json 的 API Key）
echo   [2] 演示模式（不调用在线接口，用于测试和彩排）
echo.
set /p choice=请输入 1 或 2 后回车：
if "%choice%"=="2" goto mock
goto online

:online
echo.
echo 启动中（在线模式）...
start "" cmd /c "python -m app.server"
timeout /t 2 >nul
exit

:mock
echo.
echo 启动中（演示模式）...
start "" cmd /c "python -m app.server --mock"
timeout /t 2 >nul
exit
