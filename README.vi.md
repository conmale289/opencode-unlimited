# OpenCode-Unlimited

[English](README.md) | **Tiếng Việt**

Công cụ dòng lệnh giúp xử lý giới hạn nhắn tin miễn phí hằng ngày của OpenCode: xem trạng thái quota hôm nay, phát hiện đúng khoảnh khắc bị chặn trong log, dọn banner/lỗi limit cũ, và chuyển sang đường mạng (egress) mới khi cần. Chạy được trên Windows 10/11, macOS và Linux.

> ⚠️ **Cảnh báo:** Hành vi né quota có thể vi phạm điều khoản của nhà cung cấp. Rủi ro khóa IP/tài khoản thuộc về người dùng. Công cụ này không mở thêm quyền truy cập nào — giới hạn vẫn do máy chủ OpenCode thực thi.

## Cài đặt

**Yêu cầu:** OpenCode đã cài; Node.js ≥ 22.5 (cho các tính năng SQLite/proxy bridge — nhiều lệnh vẫn chạy thiếu nó, chỉ mất phần rotation DB).

```bash
git clone https://github.com/conmale289/opencode-unlimited.git
cd opencode-unlimited
```

**macOS / Linux:**

```bash
./install.sh
```

**Windows** (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Mở terminal mới sau khi cài để `opencode-unlimited` vào PATH. Không cần quyền admin, không đụng vào registry. Trên macOS/Linux, installer chép một bản độc lập vào `~/.local/share/opencode-unlimited` (đổi bằng `OPENCODE_UNLIMITED_HOME`) và symlink vào `~/.local/bin`, nên xoá repo này sau khi cài không làm gãy lệnh.

## Bắt đầu nhanh

**Windows — chế độ tự động:**

```powershell
opencode-unlimited on
```

Lệnh này bật identity ảo, route đã kiểm chứng, plugin, watcher chạy nền và autostart theo logon. Chạy tiếp các lệnh ở dưới khi cần.

**macOS / Linux:**

```bash
opencode-unlimited on     # bật plugin shield
opencode-unlimited watch -follow -auto   # để trong terminal/tmux: tự xoay khi dính limit
```

**Thủ công:**

```powershell
opencode-unlimited usage                              # hôm nay còn bao nhiêu, reset lúc nào (UTC)
# đổi đường mạng: VPN / hotspot / nối lại router / proxy pool
opencode-unlimited reset "C:\Users\you\projects\my-app"
```

## Hết quota? Làm theo các bước

1. **Đóng OpenCode** (app desktop, TUI và cả `opencode serve` nếu đang chạy) — bản đang mở giữ kết nối cũ.
2. **Đổi địa chỉ IP thoát sang khối khác** (xem mục dưới) nếu khối hiện tại đã bị ghi là `SPENT`. Kiểm tra bằng `opencode-unlimited usage`.
3. **Chạy reset** với đường dẫn project:

   ```bash
   opencode-unlimited reset "/path/to/project"
   ```

   Lệnh này xoay identity cục bộ, gỡ các lỗi limit đã lưu, re-ID session trong thư mục đó (không đụng nội dung tin nhắn), chuyển sang proxy tiếp theo trong pool nếu có, và in IP trước/sau để đối chiếu.

4. **Mở lại OpenCode.** Banner biến mất, bạn ở trên khối mới.

Trước mọi lần ghi vào `opencode.db`, công cụ tự lưu một snapshot tại `opencode.db.before-<hành-động>-<timestamp>.bak` ngay cạnh DB, giữ lại 5 bản mới nhất cho mỗi DB (đổi bằng `OPENCODE_UNLIMITED_BACKUP_KEEP`, `0` là không prune). Cần khôi phục: đóng OpenCode rồi chép file `.bak` đè lại.

## Quota thật sự hoạt động thế nào

Ngân sách free được tính **theo khối IP thoát, theo ngày UTC**:

| Loại địa chỉ | Khối tính quota | Reset lúc |
|---|---|---|
| IPv4 | một địa chỉ — `/32` | 00:00 UTC |
| IPv6 | một tiền tố — `/64` | 00:00 UTC |

Giới hạn **không** tính theo project, session, model, thiết bị hay machine ID. Xoay `x-opencode-project` hay session ID một mình không làm đầy lại quota; câu chuyện là địa chỉ bạn đi ra từ đâu. `Retry-After` luôn rơi vào nửa đêm UTC kế tiếp.

Hai đòn bẩy thật sự:

1. **Đi ra từ một khối địa chỉ khác** — VPN, hotspot, nối lại router, hoặc `proxy pool`.
2. **Chuyển session sang provider không qua gateway này** — lệnh `model` (Windows).

Thêm một điểm hay gây hiểu nhầm: API trực tiếp (`opencode.ai inference`) có quota riêng, khác với quota trong app. Một probe trực tiếp trả `429 RAW` **không** chứng minh app đã hết quota, và ngược lại. Chỉ `usage -live` / `test -live` (gửi một tin nhắn thật qua app) mới đo đúng quota của app.

### Theo dõi tự động bằng `watch`

`watch` đọc log của chính OpenCode nên không tốn tin nhắn. Nó chỉ coi một dòng là limit thật khi dòng bắt đầu bằng `level=ERROR` — log cũng ghi lại lệnh người dùng gõ, khớp chữ thuần sẽ bắn nhầm vào bất cứ lệnh nào nhắc tới cụm từ đó.

```bash
opencode-unlimited watch                 # đọc log một lần, không tốn tin nhắn
opencode-unlimited watch -follow         # theo dõi tiếp
opencode-unlimited watch -follow -auto   # tự xoay ngay khi limit rơi vào log
opencode-unlimited watch -reset          # quét lại phần log gần đây (POSIX; Windows: -all)
```

Trên Windows, `opencode-unlimited on` khởi động đúng watcher này chạy nền kèm logon task. Trên macOS/Linux, `watch -install` đăng ký một service launchd (macOS) hoặc systemd user (Linux) chạy `watch -follow -auto`; `watch -uninstall` để gỡ. Chỉ chạy một watcher live tại một thời điểm: daemon nền và `watch -follow` thủ công dùng chung một log offset, nên bản thủ công từ chối khởi động khi bản nền đang sống (quét một lần bằng `-all`/`-reset` vẫn được phép). Nếu daemon không xoay ở event bạn kỳ vọng, đọc log của nó (`unlimited-watch.log` trên Windows) — gate xoay cho phép 5 lượt mỗi 30 phút.

## Lệnh

### Lệnh dùng được trên mọi nền tảng

| Lệnh | Tác dụng |
|---|---|
| `opencode-unlimited status` | identity, plugin, mạng và ledger khối IP hôm nay |
| `opencode-unlimited usage` | Trạng thái khối hiện tại + đồng hồ reset; `-live` gửi 1 tin nhắn thật qua app |
| `opencode-unlimited watch [-follow] [-auto]` | Đọc/theo dõi log tìm dòng limit; `-auto` tự xoay |
| `opencode-unlimited reset [path]` | Xoay identity, gỡ lỗi limit cũ, re-ID session của thư mục, đổi proxy kế tiếp |
| `opencode-unlimited test [-direct] [-live]` | Kiểm tra ledger (không tốn tin nhắn); `-direct` probe API trực tiếp; `-live` đo app thật |
| `opencode-unlimited id` | Xoay project ID (truyền thư mục để chọn project) |
| `opencode-unlimited on` / `off` | Bật/tắt plugin shield (Windows: thêm watcher + autostart) |
| `opencode-unlimited plugin install\|off\|verify\|status` | Cài/gỡ/kiểm tra plugin trong config OpenCode |
| `opencode-unlimited proxy set <url>` | Route OpenCode qua `socks5://…` hoặc `http://…` |
| `opencode-unlimited proxy off` | Bỏ proxy, đi thẳng |
| `opencode-unlimited warp on\|off\|rotate` | Đường Cloudflare WARP (tuỳ chọn) |
| `opencode-unlimited run <args...>` | Chạy OpenCode, ghi nhận khi dính free-limit |
| `opencode-unlimited identity [rotate\|restore]` | Xem/xoay identity thiết bị ảo; `restore` xoá state ảo |
| `opencode-unlimited block [ip]` | Các khối IP đã thấy hôm nay / kiểm tra một địa chỉ |
| `opencode-unlimited hunt [-Country XX] [-Tries N] [-NoProbe]` | Xoay proxy trong pool tới khi app probe báo route thông |
| `opencode-unlimited token [save\|restore\|drop]` | Lưu bản sao cục bộ của `auth.json` và khôi phục sau này |
| `opencode-unlimited sessions [path]` | Liệt kê session và ID của một thư mục |
| `opencode-unlimited model [spec] [path]` | Liệt kê model, hoặc chuyển folder sang `provider/model[#variant]` (`-Force` để bỏ kiểm tra credentials) |
| `opencode-unlimited reid <id\|path> [-Dry]` | Cấp session ID mới, giữ nguyên mọi tin nhắn |
| `opencode-unlimited clear [path]` | Gỡ lỗi free-limit đã lưu trong lịch sử của thư mục đó |
| `opencode-unlimited verify [-fix]` | Kiểm tra session decode được, không state treo |
| `opencode-unlimited version` | Version của tool (từ file `VERSION`) + version OpenCode phát hiện được |
| `opencode-unlimited proxy pool [add\|fetch\|refresh\|clear]` | Quản lý pool xoay proxy |
| `opencode-unlimited proxy next\|stats\|test\|healthreset` | Nhảy sang proxy kế tiếp, xếp hạng, probe pool, reset sức khoẻ proxy |
| `opencode-unlimited doctor` | Kiểm tra node, service, plugin, identity |
| `opencode-unlimited install` / `uninstall` | Cài đặt / gỡ plugin, slash command và state cục bộ |

### Khác biệt còn lại trên Windows

Bề mặt lệnh giờ đã giống nhau ở cả hai CLI. Phần còn đặc thù Windows:

| Lệnh | Tác dụng |
|---|---|
| `opencode-unlimited on -KeepId -NoProbe` | Tự động toàn phần nhưng giữ identity, bỏ qua probe |
| `opencode-unlimited on` (watcher nền) | Trên Windows `on` còn khởi động logon task của watcher; trên POSIX dùng `watch -install` cho launchd/systemd user service |

### Slash command trong OpenCode

Sau khi cài, gõ trong khung chat của OpenCode (Windows có đủ bộ; POSIX có `status`, `test`, `usage`, `watch`, `reset`, `id`):

```
opencode-unlimited
opencode-unlimited:reset C:\Users\you\projects\my-app
opencode-unlimited:usage
opencode-unlimited:watch -follow -auto
```

## Proxy pool

Đổi IP thủ công vẫn dùng tốt. Nếu có sẵn vài proxy và muốn `reset` tự đi vòng qua chúng:

```powershell
opencode-unlimited proxy pool add socks5://127.0.0.1:1080
opencode-unlimited proxy pool add http://user:pass@10.0.0.1:3128
opencode-unlimited proxy pool refresh   # kéo danh sách proxy miễn phí từ các nguồn mặc định
opencode-unlimited proxy stats          # bảng sức khoẻ: ok / chậm / lỗi / đang cách ly
```

Mỗi proxy có hồ sơ sức khoẻ riêng: độ trễ, số lần lỗi liên tiếp và thời gian cách ly tăng dần (5 phút → tối đa 6 giờ) sau mỗi lần lỗi. Proxy chết tự rơi xuống cuối hàng; `proxy test` probe lại toàn pool khi cần.

Bridge cục bộ nghe ở `127.0.0.1:8899` và không có xác thực — chỉ dùng trong máy của bạn, đừng đổi `--listen` ra ngoài loopback. Lưu ý riêng tư: với proxy HTTP thường (không phải CONNECT/TLS), proxy thấy toàn bộ header kể cả `Authorization`. Traffic tới gateway đi qua CONNECT nên nội dung TLS được bảo vệ đầu-cuối, nhưng metadata (đích đến, thời lượng, dung lượng) vẫn lộ.

## `reset` xoay những gì — và không đụng vào đâu

1. **Device ID ảo** — lưu trong `~/.config/opencode/unlimited-identity.json`. Không bao giờ ghi `HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid`; `identity restore` chỉ xoá file state ảo, machine GUID thật của bạn nguyên vẹn.
2. **Lỗi limit đã lưu** — gỡ các dòng `provider.free-limit` mà prompt thất bại để lại trong lịch sử và đặt outcome của session về `succeeded`. Không xoá dòng tin nhắn nào.
3. **Session ID** — một transaction cho mỗi session: mọi dòng message/part được trỏ lại, bộ đếm sự kiện đi cùng ID mới để app tiếp tục đánh số phía trên các tin nhắn đã giữ, đếm dòng trước/sau để đối chiếu, rollback khi lệch.
4. **Đường egress** — proxy kế tiếp trong pool nếu có. Với `-Hunt`, nó xoay tiếp tới khi một probe trả lời thay vì tin proxy kế tiếp mù quáng.
5. **Khối egress** — đo địa chỉ đang đi ra, ghi vào ledger cục bộ kèm quốc gia, và so sánh theo khối `/32`/`/64` chứ không so chuỗi: hai IPv6 cùng `/64` là cùng một bucket.
6. **Verify** — `verify -fix` sửa cờ idle không hợp lệ, thư mục project trùng lặp.

Khởi động lại background service không đụng vào session. `clear` không bao giờ xoá session hay tin nhắn. Re-ID không phải "nạp thêm quota" — nó cho session một danh tính sạch mới và giữ nguyên nội dung.

## Xử lý sự cố

**`usage` bảo khối đã cháy nhưng prompt vẫn chạy.**
Ngân sách còn lại không tuyến tính. Session dài phát lại toàn bộ lịch sử, nên một chat nặng có thể đốt hàng chục call cho một lượt nhìn thấy, trong khi session mới vẫn qua được.

**Banner vẫn còn sau `clear`.**
Khởi động lại app để session nạp lại từ đĩa.

**`reset` báo `same egress block`.**
VPN/hotspot/router vừa cấp địa chỉ trong cùng một khối — với IPv6 là cùng `/64`. Cùng khối, cùng bucket. Đổi kết nối rồi chạy lại, hoặc đợi 00:00 UTC.

**`watch` không tìm thấy gì.**
Lần chạy đầu nó bắt đầu từ cuối log, chỉ thấy những gì xảy ra tiếp theo. Truyền `-reset` (POSIX) / `-all` (Windows) để quét lại backlog gần đây, và chắc chắn OpenCode đã viết log ít nhất một lần.

**`watch -auto` đã xoay nhưng prompt vẫn lỗi.**
Watcher đã đổi route và kiểm chứng bằng probe. Nếu chat mở suốt quá trình, nó giữ kết nối cũ; gửi lại prompt hoặc khởi động lại app.

**Muốn lấy lại machine ID thật.**
Không có gì bị thay đổi. `opencode-unlimited identity restore` (Windows) xoá state ảo; machine GUID của bạn vẫn đúng chỗ cũ.

**`reset` báo `same egress block` dù IP đổi hẳn.**
So sánh theo khối `/32`/`/64` — hai IP khác nhau có thể vẫn cùng bucket, đặc biệt IPv6 cùng `/64`.

## Phát triển

```bash
node --check bin/opencode-unlimited lib/*.js plugins/*.js
node --test tests/
./bin/opencode-unlimited help
```

Test dùng DB SQLite tạm (fixture) cho `db-tools`/`session-reid` cùng các test nhanh cho egress/log-watch/status; CI chạy chúng trên Windows lẫn POSIX. Lưu ý: test cần Node ≥ 22.5 vì `node:sqlite`.

## Cấu trúc repo

```
bin/opencode-unlimited.ps1   CLI PowerShell (Windows, đầy đủ tính năng nhất)
bin/opencode-unlimited       CLI Node.js (macOS/Linux) + launcher .cmd cho Windows
lib/oc-info.js               Phát hiện schema/version/DB của OpenCode, snapshot DB
lib/db-tools.js              Dọn lỗi limit đã lưu, verify/sửa lịch sử
lib/session-reid.js          Đổi session/message ID kèm đối chiếu số dòng
lib/model-switch.js          Chuyển model/provider cho session (Windows)
lib/log-watch.js             Quét log tìm dòng limit
lib/egress.js                Ledger theo ngày UTC của các khối IP
lib/proxy-health.js          Hồ sơ sức khoẻ/quarantine của proxy
lib/proxy-bridge.js          Bridge HTTP(S)/SOCKS5 cục bộ
lib/identity.js              Identity thiết bị ảo (Windows)
plugins/unlimited-shield.js  Plugin OpenCode: stamp project ID + session affinity
tests/                       Test fixture Node
```

## Disclaimer

Chỉ dùng cho mục đích học tập và nghiên cứu. Không liên kết, không được chứng thực hay hỗ trợ bởi OpenCode hay bất kỳ đối tác nào của họ; mọi thương hiệu thuộc về chủ sở hữu.

- Công cụ không mở khoá bất kỳ quyền lợi nào. Giới hạn free do máy chủ OpenCode thực thi và vẫn còn hiệu lực.
- Không sửa machine ID, registry hay bất kỳ định danh hệ thống nào. Identity được xoay là file cục bộ của chính công cụ này.
- Việc sử dụng có thể vi phạm điều khoản dịch vụ của nhà cung cấp. Đó là trách nhiệm của bạn, kể cả mọi hệ quả gồm hạn chế tài khoản.
- Cung cấp "nguyên trạng", không bảo hành và không chịu trách nhiệm cho hư hại, mất dữ liệu hay hành động trên tài khoản. Tự chịu rủi ro.
- Chủ sở hữu quyền và muốn gỡ bỏ? Mở issue, sẽ được xử lý ngay, không tranh cãi.
