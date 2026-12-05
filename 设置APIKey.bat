@echo off
chcp 65001 >nul
title AI 水韵诗笺 - 设置 API Key
cd /d "%~dp0"
python tools\set_key.py
