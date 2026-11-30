#!/bin/sh
# dsh-yingguang 一键装进本机 DSH（默认 profile=web）。
# 用法：把整个目录放到手机任意位置，然后  sh install.sh
# 环境变量：DSH_HOME（默认 ~/.dsh）、YG_PROFILE（默认 web）
set -e

SRC=$(cd "$(dirname "$0")" && pwd)
HOST=${DSH_HOME:-$HOME/.dsh}
PROFILE=${YG_PROFILE:-$HOST/profiles/web}
DEST="$PROFILE/local-plugins/@local/dsh-yingguang"

if [ ! -f "$PROFILE/package.json" ]; then
  echo "找不到 DSH profile：$PROFILE"
  echo "确认 DSH 装过、且 profile 名不是 web 的话用 YG_PROFILE=<名字> sh install.sh"
  exit 1
fi

echo "==> 拷插件到 $DEST"
mkdir -p "$(dirname "$DEST")"
rm -rf "$DEST"
cp -r "$SRC" "$DEST"

echo "==> 写进 profile 的依赖与 bundles"
node -e '
const fs = require("fs");
const p = process.argv[1];
const d = JSON.parse(fs.readFileSync(p, "utf8"));
d.dependencies = d.dependencies || {};
d.dependencies["@local/dsh-yingguang"] = "link:./local-plugins/@local/dsh-yingguang";
d.dsh = d.dsh || {};
d.dsh.profile = d.dsh.profile || {};
const b = d.dsh.profile.bundles = d.dsh.profile.bundles || [];
if (!b.includes("@local/dsh-yingguang")) b.push("@local/dsh-yingguang");
fs.writeFileSync(p, JSON.stringify(d, null, 2) + "\n");
console.log("   依赖和 bundles 已更新");
' "$PROFILE/package.json"

echo "==> pnpm install"
cd "$PROFILE"
if command -v pnpm >/dev/null 2>&1; then
  pnpm install
else
  npm install
fi

echo
echo "装好了。还差一步：去 DSH App 里重启一次引擎。"
echo "重启完对 AI 说：设一下萤光，房间码 000000"
