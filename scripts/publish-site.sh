#!/usr/bin/env bash
# 把 apps/web/dist 發布到 gh-pages 分支（GitHub Pages）。
# 用法：scripts/publish-site.sh [遠端，預設 origin]
# 網站資料不在 main，CI 也沒有原始檔，所以從本機發布。分支只留最新一版，否則每次都會多出兩百 MB。
set -euo pipefail
cd "$(dirname "$0")/.."
remote=${1:-origin}

stop() { echo "停止發布：$1" >&2; exit 1; }

[ -z "$(git status --porcelain)" ] || stop "還有未提交的修改"
[ -f LICENSE ] || stop "還沒有 LICENSE"
if grep -rq "僅供開發使用" apps/web/src; then stop "界圖仍是開發用的第三方簡化版，見 docs/DECISIONS.md D009"; fi
url=$(git remote get-url "$remote" 2>/dev/null) || stop "找不到遠端 $remote"
[ -f apps/web/public/data/download/index.json ] || stop "還沒有網站資料，先執行 python -m pipeline.publish.web"

npm run check
npm run build
npm run audit -w apps/web

big=$(find apps/web/dist -type f -size +95M)
[ -z "$big" ] || stop "單檔超過 GitHub 上限：$big"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp -r apps/web/dist/. "$work"
touch "$work/.nojekyll"
version=$(git describe --tags --always)
git -C "$work" init -q -b gh-pages
git -C "$work" add -A
git -C "$work" -c user.name="$(git config user.name)" -c user.email="$(git config user.email)" \
  commit -qm "發布 $version"
git -C "$work" push --force "$url" gh-pages
echo "已發布 $version"
