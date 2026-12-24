<p align="center">
  <img src="docs/images/logo.svg" width="150" alt="Lens Hub — heo đội chong chóng tre ôm cục vàng">
</p>

<h1 align="center">Lens Hub</h1>

<p align="center">
  Extension Chrome (MV3) cá nhân gom các công cụ đọc và học ngoại ngữ vào một chỗ:<br>
  <b>một nút nổi, một popup tra từ, một trang cài đặt</b>.
</p>

<p align="center">
  <img src="docs/images/annotate.png" width="720" alt="Furigana trên tiếng Nhật và IPA trên tiếng Anh, cùng một trang">
</p>

## Tính năng

| Nhóm | Module | Làm gì |
|---|---|---|
| **Tra từ** | Popup tra từ | <kbd>Shift</kbd> + rê chuột hoặc bôi đen để tra. Một popup gom mọi nguồn, chip ở đầu popup để ẩn / hiện từng phần. |
| | Mazii | Từ điển Nhật–Việt qua API Mazii: nghĩa, Hán Việt, ví dụ, chữ Hán. |
| | Dịch | Google / Bing / Yandex (không cần khoá), nghĩa theo từ loại, dịch câu, đọc to. |
| | Phiên âm IPA | IPA tiếng Anh (Mỹ), ~126 nghìn từ offline (CMUdict), tra online khi thiếu, nút nghe. |
| **Trên trang** | Chú thích | Nhiều lớp chú thích theo ngôn ngữ của từng đoạn: furigana (hiragana / katakana / romaji, tô màu cấp JLPT), Hán Việt, IPA, nghĩa (lấy từ sổ từ hoặc dịch máy, có thể thay từ gốc bằng nghĩa). Chạy cả trong iframe và shadow DOM. |
| | Highlight | Tô sáng, ghi chú, tag, bookmark trang, sidebar, thư viện, xuất Markdown / file, tóm tắt trang bằng AI (máy chủ OpenAI-compatible). |
| | Sợi chỉ & bảng | Nối highlight với highlight (cùng trang hoặc trang khác), trang, từ vựng, ghi chú bằng sợi chỉ đỏ: sợi chỉ hiện mờ ngay trên trang web, rê chuột thì rõ lên kèm popup đầu kia, bấm để đi tới (có thanh “quay lại”). Bảng ghim nền bần: thẻ highlight, ảnh, từ, ảnh chụp, ghi chú, khung. |
| | Chụp màn hình | Vùng nhìn, cả trang, vùng chọn, một phần tử; trình chỉnh sửa (cắt, chú thích); tải PNG / JPG / PDF; lịch sử ảnh. |
| | Ảnh → link | Kéo ảnh thả vào chú heo → link tự vào clipboard. Mặc định base64 (không cần cài đặt, không công khai); thêm nguồn upload (Catbox, ImgBB — nhiều key, máy chủ riêng / API bất kỳ, nhập file .sxcu của ShareX) và kéo thả để đổi thứ tự. |
| **Học** | Sổ từ | Lưu từ / cụm từ kèm câu và trang gặp; gạch chân khi gặp lại; tự thu thập theo luật URL; xuất CSV, gửi sang Anki (AnkiConnect). |
| | Ôn tập | Lặp lại ngắt quãng FSRS: lật thẻ, chọn nghĩa, gõ từ, nghe; số từ đến hạn hiện trên nút extension. |
| | Tập trung | Pomodoro trồng cây (bỏ dở thì cây héo), chặn trang gây xao nhãng, âm thanh nền tổng hợp (mưa, gió, sóng…), chế độ đọc, thước đọc. |
| **Dữ liệu** | Lưu trữ & đồng bộ | Kho dữ liệu chung theo profile; đồng bộ qua Google (Chrome sync), WebDAV, máy chủ HTTP riêng; xuất / nhập JSON. |
| | Xuất ghi chú | Xuất highlight và sổ từ thành trang Markdown sang SilverBullet (một chiều). |
| **Chung** | Cầu nối AI | Theo dõi khung chat Gemini đang mở (gemini.google.com, Gemini in Chrome) và nối với một bridge chạy trên máy, để trợ lý bên ngoài (ví dụ Claude Code) gửi câu hỏi và đọc câu trả lời. Tắt sẵn trên mỗi máy. |

<table>
  <tr>
    <td width="50%"><img src="docs/images/lookup.png" alt="Popup tra từ: Dịch, IPA, Sổ từ"></td>
    <td width="50%"><img src="docs/images/menu.png" alt="Menu nổi hình tròn"></td>
  </tr>
  <tr>
    <td align="center">Popup tra từ (<kbd>Shift</kbd> + rê chuột)</td>
    <td align="center">Menu nổi: bấm vào chú heo</td>
  </tr>
</table>

![Highlight và sidebar](docs/images/highlight.png)

## Cài đặt

**Từ bản phát hành:** tải `lens-hub-vX.Y.Z.zip` ở trang [Releases](https://github.com/rakusvn-tttuan/extension-hub/releases), giải nén, rồi làm bước 1–2 dưới đây với thư mục vừa giải nén (Chrome không cho cài file `.crx` ngoài Chrome Web Store, nên chỉ có zip).

**Từ mã nguồn:**

```bash
npm install
npm run build          # → dist/
```

1. Mở `chrome://extensions`, bật **Developer mode**.
2. **Load unpacked** → chọn thư mục `dist/`.
3. Mỗi lần build lại: bấm **Reload** ở thẻ Lens Hub.
4. Tắt / gỡ các extension mà Lens Hub thay thế (Mazii, Mouse Tooltip Translator, Furiganator, Web Highlights…) để popup không chồng nhau.

## Hướng dẫn dùng

### Nút nổi (chú heo)

Chú heo đội chong chóng tre ở góc màn hình là nút nổi: **bấm** để mở menu tròn, **kéo** để đổi chỗ. Rê chuột vào thì heo hít hít nhanh hơn.
Đổi kiểu (không nền / vòng tròn tối) hoặc ẩn nút: Cài đặt › Chung › **Nút & menu nổi**. Khi ẩn, bấm icon Lens Hub trên thanh công cụ để mở menu.
Nút trong menu có thể đưa ra ngoài, gom vào nhóm hoặc ẩn.

### Tra từ

- Giữ <kbd>Shift</kbd> và rê chuột lên một từ, hoặc bôi đen một đoạn rồi thả chuột.
- Phím giữ khi rê chuột và khi bôi đen đổi được ở Cài đặt › Tra từ › **Cách tra**.
- Trong popup: <kbd>Esc</kbd> để đóng, nút **Lưu** để đưa từ vào sổ từ.
- Mazii cần giá trị header bí mật và đăng nhập mazii.net: Cài đặt › Tra từ › **Mazii** (chỉ lưu trên máy, không đồng bộ).

### Chú thích trên chữ

- Bật / tắt cho tab: nút **Chú thích** trong menu nổi hoặc <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>.
- Mỗi ngôn ngữ có các lớp riêng (Cài đặt › Trên trang › **Chú thích**): bật lớp, vị trí trên / dưới chữ, chỉ hiện khi rê chuột, chỉ chú thích từ trong sổ từ. Ô **Xem trước** cho thấy kết quả ngay.
- Không muốn chú thích một trang / một website: chuột phải › **Không chú thích trang này** / **Không chú thích trang web này**, hoặc ô **Trang không chú thích** trong cài đặt.
- Lớp **Nghĩa** có tuỳ chọn **Thay từ gốc bằng nghĩa** (kèm "Chỉ hiện khi rê chuột" thì chỉ đổi khi rê chuột). Copy vẫn ra câu gốc.
- Ngôn ngữ của từng đoạn: dấu tiếng Việt → thuộc tính `lang` → chữ viết → cả trang là tiếng Việt → bộ nhận diện của Chrome. Thấy chú thích sai ngôn ngữ (ví dụ IPA trên chữ tiếng Việt): bật **Hiện ngôn ngữ nhận diện (gỡ lỗi)** ở mục Chung, mỗi đoạn được viền màu theo ngôn ngữ, rê chuột xem lý do.

![Trang cài đặt, mục Chú thích](docs/images/settings.png)

### Highlight

| Phím | Việc |
|---|---|
| <kbd>Alt</kbd>+<kbd>A</kbd> | Highlight đoạn đang chọn (màu / định dạng gần nhất) |
| <kbd>Alt</kbd>+<kbd>S</kbd> | Highlight và chọn màu |
| <kbd>Alt</kbd>+<kbd>Q</kbd> | Bật / tắt highlight nhanh cho tab (bôi đen là tô) |
| <kbd>Alt</kbd>+<kbd>W</kbd> | Mở / đóng sidebar: danh sách highlight, ghi chú trang, tag, xuất file |

Thư viện highlight (tìm, lọc theo màu / tag / trang / ngày) mở từ sidebar hoặc menu nổi.

### Sợi chỉ (highlight này liên quan đến cái gì?)

- Highlight đã nối có **sợi chỉ mờ**: tới highlight khác trên cùng trang (thẳng, hoặc nút ▲ ▼ ở mép khi nó ngoài màn hình), tới thứ ở nơi khác (ghim xếp dọc lề phải).
- **Rê chuột** vào highlight: sợi chỉ của nó rõ lên, popup liệt kê các đầu kia (đoạn trích, ghi chú, loại dây: Liên quan / Xác nhận / Mâu thuẫn / Dẫn tới / Cùng ý). **Bấm** sợi chỉ, ghim hoặc một dòng trong popup để đi tới (Ctrl + bấm: tab mới). Sau khi đi, thanh **↩ Quay lại** ở đầu trang đưa về chỗ cũ.
- **Nối cùng trang**: rê chuột vào highlight, kéo **núm tròn đỏ** sang highlight khác (thả ra chỗ trống để tìm **Nối với…**).
- **Nối khác trang**: nút 🧵 trên thanh highlight (hoặc **Cầm chỉ** trong popup) → sang trang khác → bấm highlight cần nối. <kbd>Esc</kbd> để buông.
- Bật / tắt: nút **Sợi chỉ** trong menu nổi hoặc <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>; chế độ “chỉ khi rê chuột”, trang không hiện: Cài đặt › Trên trang › **Sợi chỉ & bảng**.

**Bảng ghim** (nút **Bảng** trong menu nổi, hoặc Cài đặt › Sợi chỉ & bảng › Mở bảng): mỗi bảng là một vụ / chủ đề trên nền bần.

- **Ghim lên bảng**: nút ghim trên thanh highlight hoặc <kbd>Alt</kbd>+<kbd>B</kbd> (đoạn đang chọn / highlight đang rê chuột) → vào bảng đang mở. Trong bảng: cột **＋ Thêm thẻ** tìm highlight, ảnh, trang đã lưu, từ vựng, ảnh chụp → bấm ＋ hoặc kéo thả vào bảng.
- **Ghi chú** (nhấp đúp chỗ trống, hoặc <kbd>N</kbd>) và **khung** gom nhóm (kéo khung thì thẻ bên trong đi theo).
- **Nối**: kéo **đinh ghim đỏ** của thẻ sang thẻ khác; bấm sợi chỉ để đổi loại, nhãn, ghi chú, chiều mũi tên. Sợi chỉ trên bảng và trên trang web là một: nối ở đâu cũng hiện ở cả hai. Số đỏ <kbd>+n</kbd> trên thẻ = sợi chỉ ra ngoài bảng (cột phải: **Đưa lên bảng**).
- Thẻ giữ **bản lưu** của nguồn: highlight bị xoá hay ảnh chụp chưa đồng bộ sang máy này vẫn còn đọc được.
- Kéo nền để di chuyển, <kbd>Ctrl</kbd> + lăn chuột để thu phóng, <kbd>F</kbd> vừa khung, <kbd>Delete</kbd> bỏ thẻ / sợi chỉ đang chọn; xem dạng **Danh sách** (theo khung) hoặc **Dòng thời gian** (theo ngày tạo của nguồn).
- **Gợi ý liên quan**: popup sợi chỉ trên trang và cột phải của bảng gợi ý highlight / từ có **cùng thẻ** (#tag), **cùng từ đã lưu**, **cùng bảng** → **Nối hẳn**. Rê chuột lâu trên highlight chưa nối cũng hiện gợi ý (tắt được trong cài đặt). Nút **✨ AI gợi ý** (cột phải của bảng) hỏi AI đã cấu hình ở Highlight › AI tóm tắt: chọn mục liên quan, loại sợi chỉ và lý do.
- **Xuất**: JSON Canvas (`.canvas`, mở bằng Obsidian…) hoặc Markdown.

### Sổ từ và ôn tập

- Lưu từ từ popup tra từ, phím tắt hoặc menu nổi. Từ đã lưu được gạch chân theo trạng thái (Mới / Đang học / Đã thuộc) khi gặp lại.
- **Từ trên trang này** (menu nổi) liệt kê từ trong sổ xuất hiện ở trang đang đọc.
- **Ôn tập** mở một phiên ôn theo lịch FSRS; số trên icon extension là số từ đến hạn.

### Chụp màn hình

| Phím | Việc |
|---|---|
| <kbd>Alt</kbd>+<kbd>P</kbd> | Chụp vùng đang xem |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> | Chụp cả trang (cuộn tự động) |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> | Chụp vùng chọn (kéo chuột) |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd> | Chụp một phần tử |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> | Lịch sử ảnh chụp |

### Ảnh → link

- Kéo một ảnh (file trong máy, ảnh trên trang web) lên trang: chú heo hiện ra với dòng **Thả vào chú heo**. Thả vào là xong, link nằm sẵn trong clipboard, một thông báo nhỏ cho xem lại link, mở ảnh, xoá ảnh (ImgBB). Hoặc bấm **Ảnh→link** trong menu nổi để chọn file.
- Không cần cài đặt: mặc định là **Base64** (ảnh nằm luôn trong đoạn chữ, không gửi đi đâu).
- Muốn link ngắn: Cài đặt › Trên trang › **Ảnh → link** › chọn loại nguồn → **Tiếp** → điền (tên, API key…) → **Kiểm tra** → **Lưu & thêm**. Catbox không cần tài khoản; ImgBB cần API key miễn phí và **thêm được nhiều lần, mỗi lần một key**: key này hết lượt thì tự sang key sau. Kéo thẻ (hoặc ↑ ↓) để đổi thứ tự thử; mỗi nguồn có công tắc, Sửa, Xoá. Ngoài ra: chép dạng link / Markdown / HTML, ảnh tạm tự xoá (litterbox 1–72 giờ, ImgBB), danh sách ảnh đã upload.
- **Tuỳ chỉnh (HTTP)** cho máy chủ riêng hoặc API bất kỳ: method, endpoint, kiểu body (multipart / binary / JSON / form urlencoded), header, trường gửi kèm, token (đưa vào bằng `{token}`), cách lấy link từ phản hồi (`{json:data.url}`, `{json:files[0].url}`, `{response}`, `{header:Location}` hoặc ghép `https://cdn…/{uuid}.{ext}`), link xoá, câu lỗi. Biến: `{filename} {name} {ext} {mime} {size} {uuid} {random} {timestamp} {yyyy} {mm} {dd} {hh}`, trong body thêm `{base64} {dataurl}`. Có ô **Nhập cấu hình ShareX (.sxcu)**: Zipline, XBackBone, Chevereto… xuất sẵn file này; key trong file tự được tách ra ô Token.
- Mạng có bộ lọc web (ví dụ FortiGuard ở công ty) chặn trang upload: thông báo lỗi nói rõ là mạng chặn.
- Catbox và ImgBB là link công khai: ảnh có dữ liệu nhạy cảm thì để Base64 đứng đầu. Key chỉ lưu trên máy này, không đồng bộ. Ảnh JPEG được xoá thông tin GPS / máy chụp trước khi upload.

### Tập trung

Mở **Tập trung** từ menu nổi: chọn cây, bấm bắt đầu; cây lớn dần sau mỗi phiên, dừng giữa chừng thì cây héo.
Trong lúc tập trung, các trang trong danh sách chặn bị chặn (có thể "vẫn vào" sau khi chờ).
<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd> chế độ đọc, <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> thước đọc.

![Trang Tập trung](docs/images/focus.png)

### Cầu nối AI

Cho một trợ lý chạy ngoài trình duyệt (ví dụ Claude Code) hỏi Gemini qua khung chat bạn đang mở.
Nằm trong extension vệ tinh **Lens Hub · AI** (cài riêng khi cần): `dist-sat-ai/` khi build, `lens-hub-ai-vX.Y.Z.zip` khi phát hành.

1. Cài extension "Lens Hub · Cầu nối AI" (Load unpacked). Nó tự ghép nối với Lens Hub đầu tiên chào nó (vài giây; tối
   đa 1 phút). Lens Hub khác sau đó phải được chấp nhận ở trang cài đặt của vệ tinh (biểu tượng có “!”). Không có Lens Hub vẫn chạy, chỉ thiếu chú heo.
2. Chạy bridge trên máy: `node packages/sat-ai/src/aibridge/bridge/server.mjs` (cổng 8765, chỉ nghe trên 127.0.0.1).
3. Trang cài đặt của extension vệ tinh › bật **Nối với bridge** (công tắc riêng của máy này, không đồng bộ).
4. Mở gemini.google.com; trang mở từ trước cần tải lại. Khung chat hiện trong danh sách ở trang cài đặt.
5. Gửi câu hỏi: `node packages/sat-ai/src/aibridge/bridge/cli.mjs ask --file prompt.txt`; xem các khung chat: `… cli.mjs sessions`.

Muốn gộp vào Lens Hub như trước (một extension): `npm run build:full` (→ `dist-full/`) (cài đặt nằm ở Cài đặt › Chung › Cầu nối AI).

- Khi bật, trạng thái và nội dung khung chat được gửi tới bridge trên chính máy này; tắt **Gửi nội dung chat** thì chỉ gửi số câu hỏi / câu trả lời.
- Bridge chỉ nhận extension (WebSocket từ `chrome-extension://`) và chỉ trả lời lệnh có token trong `~/.lens-hub/bridge-token`; trang web không gọi được.
- Ô nhập đang có bản nháp thì lệnh hỏi bị từ chối, trừ khi thêm `--force`.
- Chi tiết giao thức và API: [packages/sat-ai/src/aibridge/README.md](packages/sat-ai/src/aibridge/README.md).

### Extension vệ tinh

Lens Hub gồm extension chính (**hub**: popup tra từ, Dịch, Chú thích, Highlight, Sợi chỉ, Chụp màn hình, Sổ từ, Tập trung,
Lưu trữ & đồng bộ, Ảnh → link, Xuất ghi chú — luôn bật) và các **extension vệ tinh** cài riêng khi cần, mỗi cái một
quyền riêng, một bản cập nhật riêng:

| Extension | Module |
|---|---|
| Lens Hub · AI | Cầu nối AI |
| Lens Hub · Learning-JP | Furigana, Mazii, Ôn tập |
| Lens Hub · Learning-EN | Phiên âm IPA |

- Build: `dist/` (hub) và `dist-sat-<bundle>/` (`dist-sat-ai/`, `dist-sat-learning-jp/`, `dist-sat-learning-en/`) → chrome://extensions → Load unpacked từng thư mục; bản gộp tất cả: `npm run build:full` → `dist-full/`.
- Vệ tinh tự ghép nối với Lens Hub đầu tiên chào nó (không cần bấm); Lens Hub khác muốn kết nối sau đó thì phải chấp nhận ở trang cài đặt của vệ tinh.
- Cài đặt và dữ liệu cũ của module đã tách (kể cả token / API key) được chuyển sang vệ tinh khi nó ghép nối, rồi xoá khỏi hub.
- Thiếu vệ tinh nào thì phần đó tắt; thiếu Furigana thì tra từ tiếng Nhật vẫn tách từ (thô hơn, không có cách đọc).

### Cài đặt, phím tắt, dữ liệu

- Trang cài đặt chia nhóm ở menu bên trái; ô **Tìm cài đặt** tìm được cả khi gõ không dấu.
- Mọi phím tắt trong trang đổi được ở Cài đặt › Chung › **Phím tắt** (phím trống = chưa đặt).
- Đồng bộ và sao lưu: Cài đặt › Dữ liệu › **Lưu trữ & đồng bộ** (kênh Google / WebDAV / HTTP, xuất / nhập JSON). Chi tiết: [docs/SYNC.md](docs/SYNC.md).
- Mật khẩu, token, API key chỉ lưu trên máy (`chrome.storage.local`), không bao giờ đồng bộ.

### App Android / iOS (thử nghiệm)

Lens Hub cũng build được thành app điện thoại (bản gộp mọi module chạy trong WebView, không cần Chrome): dán địa chỉ trang web hoặc đoạn văn vào **Mở để đọc** rồi chạm vào từ để tra; furigana, highlight, sổ từ, ôn tập, bảng ghim và trang cài đặt dùng như trên máy tính. Trên Android, bôi đen chữ ở app khác → **Lens Hub**, hoặc **Chia sẻ** trang từ trình duyệt → **Lens Hub**.

- File cài: trang [Releases](https://github.com/rakusvn-tttuan/extension-hub/releases) — `lens-hub-app-v…-debug.apk` (Android, cài thẳng), `…-ios-simulator.zip` và `…-ios-unsigned.ipa` (iOS, chưa ký). Bản của một PR: Actions › **App** › lần chạy › Artifacts.
- Android — tra từ ngoài app: ở trang chủ của app, mục **Tra từ ngoài app** › *Bật bong bóng nổi* (cấp quyền "hiện trên ứng dụng khác"). Copy một từ ở app bất kỳ rồi chạm bong bóng: popup tra từ hiện ngay trên app đó. *Bật tự tra khi copy* mở cài đặt trợ năng — bật dịch vụ "Lens Hub — tra từ khi copy" thì vừa copy là popup hiện, không cần chạm bong bóng.
- Khác bản trên Chrome: file xuất / ảnh chụp đi qua bảng Chia sẻ của máy; chụp màn hình mới có trên Android; đồng bộ dùng kênh WebDAV / HTTP (không có kênh Google vì app không có tài khoản Chrome); không có cầu nối AI — xem [packages/app/README.md](packages/app/README.md).

## Phát triển

| Lệnh | Việc |
|---|---|
| `npm run build:app` | Thư mục web của app Android / iOS vào `dist-app/www/` (bản gộp + lớp `chrome.*` + trang đọc); `npm run test:app` = smoke test trong Chromium. APK / bản iOS do CI build (`.github/workflows/app.yml`) |
| `npm run build` / `npm run watch` | Build `dist/` (hub) và `dist-sat-<bundle>/` (mỗi extension vệ tinh); (watch: build lại khi sửa) |
| `npm run build:full` / `npm run watch:full` | Bản gộp tất cả (mọi vệ tinh build vào hub) vào `dist-full/`, không đụng `dist/`; cờ `--embed=<ds|all>`, `--sats=<ds|none>`, `--out=<thư mục>` của `scripts/build.mjs` thay cho biến môi trường (chạy được trên Windows) |
| `npm test` | Unit test (`packages/*/src/**/*.test.mjs`) |
| `npm run test:e2e [suite…] [--headed]` | E2E trong Chromium với `dist/` (Chromium của Playwright hoặc `$CHROMIUM`; `$E2E_TMP` = thư mục đặt profile Chrome tạm, mặc định Temp) |
| `npm run bump -- patch|minor|major [--pkg sat-<bundle>|app]` | Nâng version của một extension (manifest, package, lock) — mỗi commit một lần, xem `AGENTS.md` |
| `npm run pack [-- --upload]` | Bản phát hành: build đã nén + `lens-hub-vX.Y.Z.zip` (và một zip cho mỗi vệ tinh) vào `$PACK_OUT` (mặc định `release/`); `--upload` đính zip vào GitHub release cùng version |
| `node scripts/release-notes.mjs` | Ghi chú phát hành tiếng Việt (commit từ tag trước, chia nhóm như menu cài đặt). Merge PR vào `master` → test xanh → job `release` của CI tự đóng gói và tạo release `vX.Y.Z` (bỏ qua nếu tag đã có) |
| `npm run icons [-- hub|sats]` | Vẽ lại icon PNG và `docs/images/logo.svg` từ chú heo (`packages/hub/src/core/mascot.js`), và icon của từng vệ tinh từ `packages/sat-<bundle>/icon.mjs` (AI: heo tím–xanh lơ đeo kính HUD) |
| `npm run screenshots` | Chụp lại ảnh trong README (`docs/images/*.png`, cần build trước) |

```
packages/hub/src/core/          service worker, offscreen, content router, cài đặt, popup tra từ, nút nổi, trang cài đặt
packages/hub/src/modules/<id>/  module trong hub: meta / background / content / offscreen / options / build hook / tests
packages/sat-<bundle>/src/<id>/ module trong một extension vệ tinh (một vệ tinh chứa một hoặc nhiều module)
packages/shared/src/            giao thức hub ⇄ vệ tinh, runtime vệ tinh, h(), icon menu, bộ UI trang cài đặt
packages/app/                   app Android / iOS (Capacitor): lớp chrome.*, trang đọc, phần native
scripts/, test/e2e/, test/app/  build / bump / pack, E2E, smoke test của app (chạy từ thư mục gốc)
```

- Hub và extension vệ tinh: [docs/adr/0001-satellite-extensions.md](docs/adr/0001-satellite-extensions.md).

- Hợp đồng module (cách thêm module, trang cài đặt, lớp chú thích, kho dữ liệu): [docs/MODULES.md](docs/MODULES.md).
- Nguyên tắc tích hợp: extension nhỏ thì viết lại thành module; extension lớn thì chỉ giữ phần dùng; mã nguồn đóng thì thay thế, mọi endpoint / header / cookie cấu hình được trong cài đặt.

| Module | Thay cho |
|---|---|
| `furigana` (Learning-JP) + `annotate` | Furiganator (viết lại; bản gốc chỉ chạy ở khung trên cùng) |
| `mazii` (Learning-JP) | Mazii (mã nguồn đóng → giao diện riêng trên API web của Mazii, tài khoản của chính người dùng) |
| `translate` | Mouse Tooltip Translator (MIT, chỉ lấy engine dịch và đọc) |
| `ipa` (Learning-EN) | Phonetic Portal (viết lại, CMUdict offline) |
| `highlight` | Web Highlights |
| `capture` | GoFullPage, Screenshot |
| `focus` | Forest, LeechBlock (viết mới) |
| `review` (Learning-JP) | Kiểu MochiVocab (viết mới, [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs)) |

Giấy phép của mã và dữ liệu bên thứ ba: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
