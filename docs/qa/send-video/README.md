# 傳影片和 Live Photo 給角色：先查清楚

2026-12-31。查到的事和建議；「放進聊天」已經接上真的送出，第 4、5 節照做了（沒打真模型、沒在 iPhone 試）。
「建議」是我們自己定的，擁有者還沒看過。

還沒做到的：Gemini 3 的解析度整包只能設一個，同一輪又有大張照片時不指定低解析度（影片畫面照預設計費）。

## 1. 現有的能重用什麼

| 要做的事 | 現有的 | 能不能用 |
|---|---|---|
| 抽畫面 | `lib/tool-executor.ts` 4021–4085（小紅書影片：`<video>`＋canvas，3 或 5 張、寬 480、品質 0.72） | 同一種做法。原本那支只收網址、張數固定、沒匯出，所以另寫 `lib/video-clip.ts`，那支沒動 |
| 訊息種類 | `media_file`＋`fileType: "video"`（`lib/chat-storage.ts` 165、272） | 能用。`mediaType: "video"` 型別有，但沒有泡泡會畫它，不用 |
| 播放 | `components/chat/message-bubble.tsx` 的 `MediaFileBubble`（影片那段用瀏覽器自己的控制列） | 工具給的影片照舊；她傳的走新的 `VideoBubble`（有 `videoCover` 才走），按下去才讀影片 |
| 存檔 | `storeMediaBlob(…, "video")`（`lib/media-cache-storage.ts` 97） | 能用，影片原檔不壓縮 |
| 傳照片 | `PhotoInputModal`：原圖直接變成 data URL 放在訊息裡，**存的時候沒有壓縮**；送模型時才縮（`lib/chat-engine.ts` 的 `readCompressedImageDataUrl`） | 影片不能照這樣放進訊息，會很大，要用 media-store |
| 儲存空間 | 「聊天影片與檔案」已經會算、會清 `fileType: "video"`（`lib/storage-space.ts` 146） | 影片本體現成可用；封面要另外算進去（見第 4 節） |

## 2. iPhone 網頁拿不拿得到 Live Photo 會動的那段

**照官方資料和原始碼看：很可能拿不到，只會拿到那張照片。沒有實機驗過，不能說一定。**

- Safari 選檔用的是系統的選照片畫面。WebKit 的原始碼：選到的東西如果登記了「影片」型別就讀影片，否則讀「圖片」。整份檔案沒有提到 Live Photo，也沒有要 Live Photo 那種型別。
  [WKFileUploadPanel.mm](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/ios/forms/WKFileUploadPanel.mm)（`_uploadItemFromResult`、`_showPhotoPicker`）
- 只收影片（`accept="video/*"`）時，WebKit 用「影片」篩選；蘋果把影片和 Live Photo 分成兩種篩選，所以那樣很可能連選都選不到 Live Photo。
  [蘋果：選照片和影片](https://developer.apple.com/documentation/photokit/selecting-photos-and-videos-in-ios)
- App 要拿會動的那段，得用蘋果給 App 的 `PHLivePhoto`；網頁沒有對應的東西。（同上一篇）
- 外掛作者說要先存成影片，方向跟上面一致。她手機上那個外掛的縮圖會動，只證明網頁拿得到「影片」，不能證明那是 Live Photo。
- 沒找到官方文件直接寫「網頁拿不到 Live Photo」。

**存成影片的步驟（蘋果官方）**：「照片」→ 媒體類型「原況照片」→ 點那張 → 右上角「更多」→「儲存為影片」。新影片在「最近儲存」，原本那張還在。
[蘋果：在 iPhone 上將原況照片轉為影片](https://support.apple.com/zh-tw/105029)

**退路**：選到只有照片的，視窗直接說「只拿到照片，會動的那段沒有傳過來」，可以當照片傳。

### 要她在 iPhone 試的（Safari 和加到主畫面各一次）
1. 「照片」裡先挑一張 Live Photo（左上角有「原況」），另外照上面步驟把它存成影片。
2. 聊天「＋」→ 照片 → 選那張 Live Photo。看到「只拿到照片…」＝拿不到；看到能播放的預覽＝拿得到。
3. 再選剛剛存好的影片。能播放、下面 8 張小圖不一樣＝正常。8 張都長一樣、或是黑的＝iPhone 抽畫面有問題，截圖給我們。
4. 再選一支用 iPhone 直接錄的影片（直的），一樣看 8 張小圖。

## 3. 抽幾張、多大、花多少、會不會被退

一支影片不管幾張都是**同一次請求，不多打 API**；張數只影響那一次的費用。
建議：預設 8 張，長邊 384、JPEG 0.72，平均分布在整支影片。

| 模型 | 一次最多幾張 | 大小上限 | 一張 384×288 大約多少 token | 8 張／60 張 |
|---|---|---|---|---|
| Claude（官方） | 600 | 一張 10MB、整包 128MB；Bedrock 20MB、Google 代管 30MB | 154 | 1,200／9,200 |
| OpenAI（官方） | 1,500 | 整包 512MB | 看型號；detail 設 low 的 4o、4.1 是固定的基本費 | 看型號 |
| Gemini 3 以後 | 3,600 | 圖直接放進請求時整包 20MB | 沒指定時每張 1,120；指定低解析度 280 | 9,000／67,200（低解析度 2,200／16,800） |
| Gemini 較舊 | 3,600 | 同上 | 長邊 384 以內每張 258，再大會切塊變好幾倍 | 2,100／15,500 |
| DeepSeek（deepseek-flash） | 600 | 一張 32MB、整包 48MB | 最多 1,024 | 最多 8,200／61,400 |
| Grok | 沒有固定上限 | 一張 25MB | 文件沒寫 | — |
| Groq | 看型號，3 或 5 | 20MB（文件寫的是圖片網址，直接放圖的沒寫） | 1,026–2,048 | 8 張就會被退 |
| Mistral | 官方頁沒寫 | 官方頁沒寫 | 寬×高÷784 | 1,100／8,500 |
| OpenRouter、其他中轉 | 各家不同，沒有數字 | 各家不同 | 同上游 | 查不到，不亂猜 |

來源：[Claude 圖片](https://platform.claude.com/docs/en/build-with-claude/vision)、[Claude 請求大小](https://platform.claude.com/docs/en/api/overview#request-size-limits)、[OpenAI](https://developers.openai.com/api/docs/guides/images-vision)、[Gemini 圖片](https://ai.google.dev/gemini-api/docs/image-understanding)、[Gemini 解析度](https://ai.google.dev/gemini-api/docs/media-resolution)、[DeepSeek](https://api-docs.deepseek.com/guides/vision)、[Grok](https://docs.x.ai/docs/guides/image-understanding)、[Groq](https://console.groq.com/docs/vision)、[Mistral](https://docs.mistral.ai/capabilities/vision)、[OpenRouter](https://openrouter.ai/docs/guides/overview/multimodal/image-understanding)。Claude 的 token 用官方公式「寬÷28 進位 × 高÷28 進位」自己算；其餘是文件數字乘張數。

- **Gemini 3 最容易變貴**：Float 現在沒指定圖片解析度，60 張會到六萬多 token。接功能時，影片畫面要指定低解析度。
- **送出前先擋**：知道上限的（目前只有 Groq，抓最小的 3）超過就不能按；畫面加起來超過 12MB 也不能按。中轉站的上限查不到，擋不了，視窗也沒有假裝知道。
- **沒開圖片辨識**：可以送，但先說「看不到畫面」；給模型的字也說沒看到。
- **太長**：建議一分鐘內。Gemini 自己讀影片預設是一秒一張，還提醒動作快會漏（[官方](https://ai.google.dev/gemini-api/docs/video-understanding)）；8 張配 60 秒是七秒半才一張。超過一分鐘只提醒，不擋。「一分鐘」是我們取的線，不是官方上限。
- **太大**：影片原檔會佔手機空間。建議超過 200MB 只能選「只留封面」；這條還沒做，數字也沒實測。
- **HEVC**：WebKit 預設請系統給「相容」的版本，但蘋果沒保證一定轉成 H.264。在 iPhone 上自己抽沒問題的機會高；**同一支影片搬到電腦或 Android 可能不能播**，封面和畫面已經是 JPEG，不受影響。
- **iPhone 抽畫面**：WebKit 有一則還沒關的舊回報，說跳到某秒後畫出來的還是第一格（[194986](https://bugs.webkit.org/show_bug.cgi?id=194986)，2019，macOS）。電腦上的 Chrome 正常，iPhone 要靠上面第 3、4 步確認。
- **不重新壓影片**：瀏覽器內建的錄製方式等於把影片從頭播一遍重錄，慢又不穩，不加套件就不做。

### 跟「傳入最近圖片數」撞到的地方
這個設定預設只帶 **1** 張（`lib/chat-storage.ts` 28），而且一則訊息現在只能帶一張圖（組裝那邊的 `imageUrl`）。照現況接，8 張只會到 1 張。
建議：一支影片的畫面整組帶，**只在她傳的那一次**（含重新生成）帶；之後的回合只留文字「傳過一支影片」。不然接下來每一次回覆都會重付這 8 到 60 張的錢。

## 4. 其他地方會不會壞

| 地方 | 照現況接會怎樣 | 要補什麼 |
|---|---|---|
| 給模型的歷史 | 沒寫附言的影片，內容是空的，**整則不見**；有附言就只剩附言（`llm-prompt-assembler.ts` 1401、`!body.trim()` 那行） | 加影片那一句，私聊、群聊、畫面群聊路徑都要 |
| 記憶整理 | 會被寫成「工具生成的影片」；有附言時完全不提影片（`short-term-assembler.ts` 175） | 改成「她傳的影片」；不把畫面內容寫進去，除非他當時真的說過 |
| 訊息預覽、搜尋、通知 | 顯示「[檔案]」（`chat-storage.ts` 609）；搜尋吃同一份字 | 改「[影片] 附言」；搜得到「影片」兩個字 |
| 引用 | 引用的是附言；沒附言就是空的（`chat-room.tsx` 的 `quotePreview`） | 沒字時用「[影片]」。照片現在也一樣是空的，屬於舊問題 |
| 重新生成 | 讀同一份紀錄，訊息不會壞 | 要重新帶一次畫面，所以畫面要跟著訊息存（8 張約 0.2MB） |
| 刪除、收回 | 跟照片一樣：訊息刪了，檔案留到「沒人用的媒體」清理才刪；收回會把媒體拿掉 | 不用補 |
| 清空間 | `cleanChatMedia` 只刪 `mediaUrl`，封面會留著 | 正好是要的：封面留、標「影片已清掉」。要補的是把封面、畫面算進大小 |
| 完整備份 | 影片在媒體庫裡，會一起進備份，備份會變大；選「不含圖片」時要確認影片也不帶 | 「只含最近幾天圖片」會丟封面、卻留影片（`data-management/idb.ts` 339 只看圖片類），要一起處理 |
| 還原 | `keep-media.ts` 的保留名單沒有封面 | 加上封面、畫面欄位 |
| 單一聊天匯出 | 只帶 `mediaUrl`（`chat-record-transfer.ts` 53），**封面會掉** | 加上封面、畫面 |
| 雲端推送 | 事先組好的內容會帶到當時的圖片；影片畫面一起帶會很大 | 雲端那份只帶文字，不帶畫面 |
| 微信雲端 | 只濾掉 `data:` 的圖，手機裡的檔案代號雲端讀不到（`weixin-cloud-sync.ts` 2542） | 影片只留文字 |
| LINE、微信 | 外面傳進來的影片現在本來就不收，這次不做；在 Float 傳過的影片，只以文字出現在歷史裡 | 跟著歷史那一句就好 |
| 群聊 | 群聊是一次請求、大家共用同一份歷史 | 畫面帶一次就好，不會每個人各付一次 |
| 外掛、自訂 App | 讀得到 `fileType: "video"` 和檔案 | 不用補 |

接功能時另外兩件：
- 送出後訊息**馬上出現**在聊天裡，走現在傳照片那條（存好 → 放進畫面 → 等她按星星），不用退出再進來。
- 封面、畫面、影片都存好才放進聊天；空間不夠就停在視窗裡說清楚，不留半則。
- 影片是複製進 Float 的，相簿裡刪掉不影響聊天。

## 5. 給模型看的字（已接，`lib/video-clip.ts`）

她傳影片、他看得到畫面的那一次：

> [影片：約 {秒數} 秒]接著的 {張數} 張圖是同一支影片依時間先後抽出的畫面，不是分開拍的照片。你只看得到這些畫面，沒有收到聲音。禁止假裝聽到影片裡的說話、音樂或任何聲響；禁止把畫面之間沒看到的事當成看到；禁止逐張報告畫面。

沒開圖片辨識：

> [影片：約 {秒數} 秒]影片的畫面和聲音都沒有收到。禁止假裝看過或聽過，禁止描述或猜測影片內容。

之後的回合：

> [影片：約 {秒數} 秒，先前傳來的]現在看不到畫面，也沒有聲音。禁止補出當時對話裡沒提過的內容。

有附言就接在後面，照她原本的字。
