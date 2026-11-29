#!/bin/sh
# Chạy server CS và tự chạy lại ngay trong container khi engine crash.
#
# Lý do:
# - Server của image balintsoos đôi khi crash ("double free or corruption"). Sau khi crash, trình
#   xử lý lỗi của engine treo, tiến trình không thoát: phải tự phát hiện và kill.
# - Không để Docker khởi động lại container: Docker Desktop (Mac) hay mất cổng UDP 27018 sau khi
#   container khởi động lại, người chơi không vào lại được. Chạy lại tiến trình bên trong container
#   thì cổng vẫn giữ nguyên.
cd /xashds || exit 1

FIFO=/tmp/xash.log
# Lệnh console cho server (thay rcon): sảnh ghi vào đây qua `docker exec`, chỉ khi người gửi có quyền.
# Mở FIFO ở chế độ đọc-ghi (fd 3) để engine không nhận EOF khi chưa ai ghi.
CMD=/tmp/cmd
rm -f "$CMD"
mkfifo "$CMD" || exit 1
exec 3<>"$CMD"
# Ping cho bảng điểm: cứ 10 giây gửi `status`, kết quả ghi vào logs/status.txt (container score đọc),
# không in ra docker logs cho đỡ rối.
( while sleep 10; do echo status >&3; done ) &
STATUS=/xashds/cstrike/logs/status.txt
MODELS=/xashds/cstrike/logs/models.txt  # "tên<TAB>model" từng người (clientinfo)

while :; do
  rm -f "$FIFO"
  mkfifo "$FIFO" || exit 1
  CRASHED=

  ./xash +ip 0.0.0.0 -port 27015 -game cstrike "$@" <&3 >"$FIFO" 2>&1 &
  PID=$!

  # Chuyển log ra stdout (docker logs) và theo dõi dấu hiệu crash.
  ST=
  INFO=
  while IFS= read -r line; do
    case "$line" in
      *"] map: "*) continue ;;
      *"# score ping"*)
        ST=; INFO=; SLOTS=
        [ -f "$MODELS.new" ] && mv -f "$MODELS.new" "$MODELS"
        ST=1; : >"$STATUS.new"; : >"$MODELS.new"; continue ;;
    esac
    if [ -n "$ST" ]; then
      case "$line" in
        *"	"*)
          printf '%s\n' "$line" >>"$STATUS.new"
          rest=${line#*] }
          rest=${rest#"${rest%%[! ]*}"}
          SLOTS="$SLOTS ${rest%% *}"
          continue ;;
        *)
          ST=; mv -f "$STATUS.new" "$STATUS"
          # Hỏi userinfo từng người (lấy model nhân vật, cho giọng radio nữ / nam ở client)
          for n in $SLOTS; do echo "clientinfo $n" >&3; done
          continue ;;
      esac
    fi
    # Kết quả `clientinfo`: "userinfo", "--------", rồi các dòng "khoá <ESC>[0mgiá trị"
    case "$line" in
      *"] userinfo") INFO=1; NAME=; continue ;;
    esac
    if [ -n "$INFO" ]; then
      case "$line" in
        *"] --------") continue ;;
        *"] name "*"[0m"*) NAME=${line##*"[0m"}; continue ;;
        *"] model "*"[0m"*) printf '%s\t%s\n' "$NAME" "${line##*"[0m"}" >>"$MODELS.new"; continue ;;
        *"[0m"*"[0m"*) continue ;;
        *) INFO= ;;
      esac
    fi
    printf '%s\n' "$line"
    case "$line" in
      *"double free or corruption"* | *"Crash: signal"* | *"uncaught target signal"*)
        # Chờ 3 giây để trình xử lý lỗi của engine in backtrace (tên hàm gây crash) ra log, rồi mới
        # kill. Vòng đọc vẫn chạy để chép backtrace, kết thúc khi engine bị kill và FIFO đóng.
        if [ -z "$CRASHED" ]; then
          CRASHED=1
          echo "watchdog: engine crash, chờ 3 giây lấy backtrace rồi chạy lại server"
          ( sleep 3; kill -9 "$PID" 2>/dev/null ) &
        fi
        ;;
    esac
  done <"$FIFO"

  kill -9 "$PID" 2>/dev/null
  wait "$PID" 2>/dev/null
  echo "watchdog: server dừng, chạy lại sau 1 giây"
  sleep 1
done
