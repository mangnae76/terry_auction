#!/bin/zsh
# 운영배포 — 개발 주소(dev 채널)에서 확인한 판을 그대로 운영 주소로 복사한다(다시 빌드하지 않음).
# 두 번 눌러 실행. 바탕화면 복사본도 이 파일과 같다.
PROJECT="terryauction-6b374"
DEV_URL="https://terryauction-6b374--dev-79tpjcas.web.app/web"
LIVE_URL="https://terryauction-6b374.web.app/web"
LOG="$HOME/Library/Logs/myturn-live-deploy.log"
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"

echo ""
echo "  개발 주소  $DEV_URL"
echo "  운영 주소  $LIVE_URL"
echo ""
echo "  개발 주소에 있는 판을 운영으로 올립니다."
printf "  올릴까요? (y 입력 후 엔터) "
read -r ans
if [[ "$ans" != "y" && "$ans" != "Y" ]]; then
  echo "  취소했습니다."; echo ""; read -r "?  엔터를 누르면 닫힙니다." ; exit 0
fi

echo ""
echo "  올리는 중…"
out="$(npx -y firebase-tools hosting:clone "$PROJECT:dev" "$PROJECT:live" 2>&1)"
rc=$?
{ echo "== $(date '+%Y-%m-%d %H:%M:%S') rc=$rc"; echo "$out"; } >> "$LOG"
echo ""
if [[ $rc -eq 0 ]]; then
  echo "  운영 배포 끝 · $(date '+%m-%d %H:%M')"
  echo "  $LIVE_URL"
else
  echo "  운영 배포 실패 — 아래 내용을 Claude 에게 보여 주세요."
  echo "$out" | tail -8
fi
echo ""
read -r "?  엔터를 누르면 닫힙니다."
