#!/bin/bash
cd "$(dirname "$0")" || exit 1
echo "家庭书房启动中，浏览器将打开 http://localhost:8090"
node server.js
