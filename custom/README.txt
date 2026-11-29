Nội dung tuỳ chỉnh, đóng gói vào web-ghcr/custom-pack.zip (mọi người chơi đều tải, kể cả khi tắt HD).

Model nhân vật (phải có CÙNG file ở server qua image zstrike (Dockerfile) và ở client qua
custom-pack.zip; lệch file thì server CS kiểm tra model và có thể crash):
  models/player/leet/leet.mdl   Angelina (CSO)       thay Elite Crew  (Scambodia / T, số 2)
                                nguồn: [CSO]Angelina_customized/models/buffclass24s2tr.mdl
                                bản tóc dài: buffclass24s2tr_LongHair.mdl
  models/player/gsg9/gsg9.mdl   Choi Ji Yoon (CSO)   thay GSG-9       (zSafety / CT, số 2)
                                nguồn: [CSO]Princess Choi Ji Yoon/model/buffclass24s4ct.mdl

Giọng radio nữ (chỉ ở client): sound/radio_f/<file>.wav, cùng tên với sound/radio/<file>.wav gốc.
  Tạo bằng giọng đọc Samantha của macOS (say) + ffmpeg lọc thành tiếng bộ đàm. Client phát giọng này
  khi người gửi radio dùng nhân vật nữ (leet, gsg9): xem web-ghcr-122/src/client-src/radio.ts.

Tiếng chết / headshot nữ (chỉ ở client): sound/female/<leet|gsg9>/die1-4.wav, headshot1-2.wav, lấy từ
  thư mục sound/ của 2 bộ model CSO (die3, die4 cắt còn 2,6 giây). Client tắt tiếng chết gốc trong engine
  và tự phát theo model của nạn nhân (radio.ts, playDeath).

Tên 2 phe (chỉ cần ở client): CT -> zSafety, T -> Scambodia
  resource/cstrike_english.txt, titles.txt  sinh bằng rename_teams.py từ file gốc trong gamefiles-lite.zip

Đóng gói lại sau khi sửa:
  cd custom && zip -9 -rq ../web-ghcr/custom-pack.zip.new cstrike && cat ../web-ghcr/custom-pack.zip.new > ../web-ghcr/custom-pack.zip && rm ../web-ghcr/custom-pack.zip.new
(ghi đè bằng cat để giữ nguyên file đang được mount vào container)
