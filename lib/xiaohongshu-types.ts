import { DEFAULT_XIAOHONGSHU_BILINGUAL_PROMPT } from "./bilingual-prompt-defaults";

export type XiaohongshuTabId = "home" | "video" | "publish" | "messages" | "profile";

export type XiaohongshuAuthorType = "user" | "npc" | "character";
export type XiaohongshuNoteType = "post" | "video";
export type XiaohongshuTone = "ivory" | "mist" | "blush" | "graphite";

export type XiaohongshuComment = {
  id: string;
  noteId: string;
  authorType: XiaohongshuAuthorType;
  authorId: string;
  authorName: string;
  text: string;
  replyTo?: string;
  replyToCommentId?: string;
  likeCount: number;
  dislikeCount: number;
  liked: boolean;
  disliked: boolean;
  createdAt: string;
  unread?: boolean;
};

export type XiaohongshuNote = {
  id: string;
  type: XiaohongshuNoteType;
  feedScope?: "discover" | "nearby";
  source: XiaohongshuAuthorType;
  authorId: string;
  authorName: string;
  title: string;
  body: string;
  videoDescription?: string;
  coverIcon: string;
  tone: XiaohongshuTone;
  tags: string[];
  likeCount: number;
  saveCount: number;
  commentCount: number;
  liked: boolean;
  saved: boolean;
  recentLikeNames: string[];
  recentSaveNames: string[];
  comments: XiaohongshuComment[];
  /** 按過讚、收藏過的角色；同名的兩位各算各的 */
  likedByCharacterIds?: string[];
  savedByCharacterIds?: string[];
  imageAssetId?: string;
  imageAssetIds?: string[];
  imageDescription?: string;
  imageWidth?: number;
  imageHeight?: number;
  imageCompressedAt?: string;
  imageCleanedAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type XiaohongshuUserProfile = {
  nickname: string;
  handle: string;
  ipLocation: string;
  signature: string;
  gender: string;
  followingCount: number;
  followerCount: number;
  likedAndSavedCount: number;
  coverImageAssetId?: string;
};

export type XiaohongshuSettings = {
  bilingualTranslationEnabled: boolean;
  collapseBilingualTranslation: boolean;
  bilingualTranslationPrompt: string;
  npcIdentityGuardPrompt: string;
  npcFeedPrompt: string;
  npcUserPostReactionPrompt: string;
  npcCommentReplyPrompt: string;
  npcMoreCommentsPrompt: string;
  npcDmReplyPrompt: string;
  participantCharacterIds: string[];
  sendToCharacterProbability: number;
};

export type XiaohongshuNotificationType = "like" | "save" | "comment" | "dm" | "follow";

/** 筆記標題幾個字、一篇幾個標籤、一個標籤幾個字 */
export const XIAOHONGSHU_TITLE_MAX = 80;
export const XIAOHONGSHU_TAG_COUNT_MAX = 6;
export const XIAOHONGSHU_TAG_MAX = 18;

export type XiaohongshuNotification = {
  id: string;
  type: XiaohongshuNotificationType;
  noteId?: string;
  /** 留言通知說的是哪一則留言；舊通知沒有 */
  commentId?: string;
  actorName: string;
  text: string;
  count?: number;
  thumbnailText?: string;
  direction?: "incoming" | "outgoing";
  threadId?: string;
  threadName?: string;
  unread: boolean;
  createdAt: string;
};

export type XiaohongshuDraftImage = {
  assetId?: string;
  dataUrl?: string;
  description?: string;
  width?: number;
  height?: number;
};

export type XiaohongshuUserPostInput = {
  title: string;
  body: string;
  tags: string[];
  image?: XiaohongshuDraftImage;
  images?: XiaohongshuDraftImage[];
};

export type XiaohongshuUserInteractions = {
  likedNoteIds: string[];
  savedNoteIds: string[];
  commentedNoteIds: string[];
};

export type XiaohongshuAccount = {
  type: XiaohongshuAuthorType;
  id: string;
  name: string;
  avatar?: string;
  followedAt: string;
};

export type XiaohongshuSocialGraph = {
  following: XiaohongshuAccount[];
  followers: XiaohongshuAccount[];
};

export type XiaohongshuState = {
  profile: XiaohongshuUserProfile;
  settings: XiaohongshuSettings;
  notes: XiaohongshuNote[];
  feedHiddenNoteIds: string[];
  notifications: XiaohongshuNotification[];
  userInteractions: XiaohongshuUserInteractions;
  socialGraph: XiaohongshuSocialGraph;
  updatedAt: string;
};

export type ParsedXiaohongshuNpcFeed = {
  homeNotes: XiaohongshuNote[];
  videoNotes: XiaohongshuNote[];
  nearbyNotes: XiaohongshuNote[];
};

/** 解析出的新評論；localNumber 是模型寫的「評論N」編號，寫入時用來對回本次的樓中樓。 */
export type ParsedXiaohongshuNewComment = Pick<XiaohongshuComment, "authorName" | "text" | "replyTo" | "replyToCommentId"> & {
  localNumber?: number;
};

export type ParsedXiaohongshuNpcReaction = {
  likeCount: number;
  saveCount: number;
  recentLikeNames: string[];
  recentSaveNames: string[];
  comments: ParsedXiaohongshuNewComment[];
  directMessages: Array<{ name: string; text: string }>;
  followerNames: string[];
};

export type ParsedXiaohongshuCharacterThreadItem = {
  /** 原始延伸編號，用於保持 "延伸N" 引用關係 */
  number: number;
  /** 延伸評論作者名；如果與角色名或小紅書顯示名一致，apply 時識別為 character，否則為 npc */
  authorName: string;
  text: string;
  /** 引用目標：字串 "主評論" 表示掛在角色主評論下；"延伸N" 表示掛在前面的延伸評論下；內建預設為主評論 */
  replyTo?: string;
};

export type ParsedXiaohongshuCharacterActivity = {
  comments: Array<{
    noteId: string;
    text: string;
    liked: boolean;
    saved: boolean;
    thread?: ParsedXiaohongshuCharacterThreadItem[];
  }>;
  post?: {
    type: XiaohongshuNoteType;
    title: string;
    body: string;
    coverIcon: string;
    tags: string[];
    likeCount: number;
    saveCount: number;
    commentCount: number;
    recentLikeNames: string[];
    recentSaveNames: string[];
    imageDescription?: string;
    videoDescription?: string;
    comments: ParsedXiaohongshuNewComment[];
  };
};

export type ParsedXiaohongshuCharacterReaction = {
  comment: string;
  liked: boolean;
  saved: boolean;
  followedAuthor: boolean;
  thread?: ParsedXiaohongshuCharacterThreadItem[];
};

export type ParsedXiaohongshuCharacterMentionReply = {
  comment: string;
  thread?: ParsedXiaohongshuCharacterThreadItem[];
};

export type ParsedXiaohongshuNpcCommentReply = {
  comments: ParsedXiaohongshuNewComment[];
};

export type ParsedXiaohongshuNpcDmReply = {
  messages: string[];
};

export const DEFAULT_XIAOHONGSHU_PROFILE: XiaohongshuUserProfile = {
  nickname: "我",
  handle: "rednote_user",
  ipLocation: "未知",
  signature: "記錄一點日常。",
  gender: "♀",
  followingCount: 0,
  followerCount: 0,
  likedAndSavedCount: 0,
};

/** 網友一律台灣口吻：每個會寫到網友的請求都帶這一句，存著舊提示詞或自己寫提示詞的人也一樣 */
const NETIZEN_TONE = "暱稱、標題、正文、評論和私訊都照台灣人平常在網路上講話的口吻和用詞寫。每則留言的開頭、句型和口氣都要不一樣，禁止兩則用同一種說法。禁止用大陸網路用語，例如「絕絕子」「家人們」「集美」「寶子」「種草」「拔草」「蹲後續」「YYDS」。";
export const XIAOHONGSHU_NPC_TONE_LINE = `網友口吻：網友都是台灣人，${NETIZEN_TONE}上面的提示詞另外指定了口吻的，照提示詞。`;
/** 角色入口裡只管路人；角色自己怎麼說話照人設 */
export const XIAOHONGSHU_PASSERBY_TONE_LINE = `路人口吻：你寫到的路人網友都是台灣人，${NETIZEN_TONE}這只管路人；你自己說話照你的人設，不受影響。`;

export const DEFAULT_XIAOHONGSHU_NPC_IDENTITY_GUARD_PROMPT = [
  "<xiaohongshu_npc_identity_guard>",
  "以下名字屬於真實角色或使用者，NPC 嚴禁冒用這些名字作為筆記作者、評論作者、回覆作者、點讚/收藏/關注暱稱或私信傳送者：",
  "{{xiaohongshuReservedNames}}",
  "如果需要普通路人，請自創與上述名單不相同、不近似的暱稱。",
  "</xiaohongshu_npc_identity_guard>",
].join("\n");

export const DEFAULT_XIAOHONGSHU_NPC_FEED_PROMPT = [
  "你正在生成一個仿小紅書首頁內容流。",
  "請輸出 6 條 #首頁筆記、6 條 #影片筆記、4 條 #附近筆記，每條都要像真實小紅書陌生網友內容。",
  "內容可以是生活分享、吐槽、求助、推坑、城市日常、情緒記錄、教學、穿搭、美食、學習、工作、旅行等。",
  "如果上下文給出使用者關注的帳號，可以適當提高這些帳號再次出現的機率，但不要每次都出現。",
  "如果上下文給出 [使用者IP屬地]，#附近筆記 需要圍繞該屬地或同城/附近城市生成本地生活、同城吐槽、附近求助、城市日常等內容。",
  "每條筆記要包含點讚數、收藏數、評論數和 3 到 8 條評論；輸出的評論只是評論區樣例，不代表全部評論。",
  "如需樓中樓，使用 [評論N回覆對象]評論M，其中 M 必須是前面已經出現過的評論編號。",
  "樓中樓示例：評論2回覆評論1時，必須寫 [評論2回覆對象]評論1，不要寫暱稱、評論ID或其他文字。",
  "",
  "活人感要求：",
  "- 筆記以碎片化、去精緻化的日常分享為主，標題正文口語化、可用網路用語/表情/不完整句，不煽情、不裝腔作勢、不寫長篇大論；多種形式並存（吐槽、疑問、求助、推坑、踩雷、曬圖、碎碎念等）。",
  "- *絕對禁止講大道理、爹味說教、強行把日常上升高度*，內容落於實際、輕鬆幽默。",
  "- 評論區禁止一邊倒誇作者；NPC不臉譜化，多種性格並存（尖銳的、溫和的、挑事的、看戲的、敲碗後續的、離題的、硬槓的、求連結的），可體現不同觀點甚至輕微爭執。",
  "- *絕對禁止“引用正文/評論原文+這句太真實了/說到我心坎裡了”這種格式*。",
  "",
  "輸出格式：",
  "#首頁筆記1",
  "[作者]暱稱",
  "[標題]標題",
  "[正文]正文",
  "[圖示]單個 emoji 或符號",
  "[點讚]數字",
  "[收藏]數字",
  "[評論數]數字",
  "[標籤]標籤1、標籤2",
  "[評論1作者]暱稱",
  "[評論1內容]評論內容",
  "[評論2作者]暱稱",
  "[評論2回覆對象]評論1",
  "[評論2內容]回覆評論1的樓中樓內容",
  "",
  "#影片筆記1",
  "[作者]暱稱",
  "[標題]標題",
  "[正文]發布文案",
  "[影片描述]影片畫面描述",
  "[圖示]單個 emoji 或符號",
  "[點讚]數字",
  "[收藏]數字",
  "[評論數]數字",
  "[標籤]標籤1、標籤2",
  "[評論1作者]暱稱",
  "[評論1內容]評論內容",
  "[評論2作者]暱稱",
  "[評論2回覆對象]評論1",
  "[評論2內容]回覆評論1的樓中樓內容",
  "",
  "#附近筆記1",
  "[作者]暱稱",
  "[標題]標題",
  "[正文]同城/附近相關正文",
  "[圖示]單個 emoji 或符號",
  "[點讚]數字",
  "[收藏]數字",
  "[評論數]數字",
  "[標籤]標籤1、標籤2",
  "[評論1作者]暱稱",
  "[評論1內容]評論內容",
  "[評論2作者]暱稱",
  "[評論2回覆對象]評論1",
  "[評論2內容]回覆評論1的樓中樓內容",
].join("\n");

export const DEFAULT_XIAOHONGSHU_NPC_USER_POST_REACTION_PROMPT = [
  "你正在模擬小紅書陌生網友對使用者剛發布筆記的互動。",
  "根據使用者筆記內容、TAG、圖片內容、已有評論，生成自然的平臺互動。",
  "需要輸出點讚數、收藏數、前兩個點讚暱稱、前兩個收藏暱稱、評論、新增關注和私信。",
  "如果這條筆記可能吸引新粉絲，請輸出 [新增關注]數字 和 [關注使用者N]暱稱；如果沒有新增關注，可以填 0 或省略。",
  "所有評論和回覆都來自小紅書陌生網友，不能是發文的人。",
  "發文的人不能出現在點讚、收藏、關注的暱稱裡，也不能是私信的傳送者。",
  "不要用使用者的暱稱、小紅書帳號或設定的名字，也不要用「原PO」「樓主」「本人」「我自己」的口氣，寫成使用者在自己的筆記下互動。",
  "絕對禁止以{{user}}身份評論、回覆。",
  "評論可以包含樓中樓；如需樓中樓，使用 [評論N回覆對象]評論M。",
  "樓中樓示例：評論2回覆評論1時，必須寫 [評論2回覆對象]評論1，不要寫暱稱、評論ID或其他文字。",
  "",
  "活人感要求：",
  "- 評論要短、口語化，像隨手一打的真實評論，可用網路用語/表情/不完整句；不煽情、不裝腔作勢、不寫長篇大論。",
  "- 評論落到具體的圖/正文/TAG細節或真實反應（吐槽、好奇、共鳴、調侃、提問、求連結、踩雷提醒），*絕對禁止講大道理、爹味說教、強行昇華或客服式總結*。",
  "- 評論區禁止一邊倒誇原PO；NPC不臉譜化，多種性格並存（尖銳/溫和/挑事/看戲/敲碗後續/硬槓/離題），可有不同觀點甚至輕微爭執。",
  "- *絕對禁止“引用筆記原文+這句太真實了”這種格式*。",
  "- 私訊也要口語自然，別像客服或行銷帳號。",
  "",
  "輸出格式：",
  "#使用者筆記互動",
  "[點讚]數字",
  "[點讚使用者1]暱稱",
  "[點讚使用者2]暱稱",
  "[收藏]數字",
  "[收藏使用者1]暱稱",
  "[收藏使用者2]暱稱",
  "[新增關注]數字",
  "[關注使用者1]暱稱",
  "[關注使用者2]暱稱",
  "",
  "[評論1作者]暱稱",
  "[評論1內容]評論內容",
  "[評論2作者]暱稱",
  "[評論2回覆對象]評論1",
  "[評論2內容]樓中樓回覆內容",
  "",
  "#私信1",
  "[名稱]暱稱",
  "[正文]私信內容",
].join("\n");

export const DEFAULT_XIAOHONGSHU_NPC_COMMENT_REPLY_PROMPT = [
  "你正在模擬小紅書陌生網友在一條筆記評論區裡繼續接話。",
  "根據筆記內容、使用者剛發的評論/回覆、被回覆評論和已有評論，生成自然的評論區回覆。",
  "回覆可以來自被評論的人，也可以來自其他路人；如果不適合回覆，可以只輸出 1 條。",
  "絕對禁止以{{user}}身份評論、回覆。",
  "如需樓中樓，使用 [評論N回覆評論ID]填寫上下文裡給出的評論ID。",
  "評論ID 示例：如果上下文裡有 [評論ID]某條真實評論ID，回覆這條評論時就寫 [評論1回覆評論ID]某條真實評論ID。",
  "不要填寫“評論1”、暱稱、“被回覆評論ID”、“候選評論ID”等佔位文字；必須完整複製上下文裡的真實 [評論ID]。",
  "",
  "活人感要求：",
  "- 回覆像真實評論區接話，短、口語、就事論事，可用網路用語/表情/梗；不寫長篇大論、不煽情、不裝腔作勢。",
  "- 針對對方那句話自然往下聊（調侃、反問、附和、小小吐槽、離題），*絕對禁止說教、爹味、強行昇華或客服式回應*。",
  "- 多條回覆之間性格各異、可有不同觀點甚至拌嘴，禁止集體吹捧原PO或某一方。",
  "- *絕對禁止“引用對方原話+這句太真實了”這種格式*。",
  "",
  "輸出格式：",
  "#評論回覆",
  "[評論1作者]暱稱",
  "[評論1回覆評論ID]從上下文複製的真實評論ID",
  "[評論1內容]回覆內容",
  "",
  "[評論2作者]暱稱",
  "[評論2回覆評論ID]從上下文複製的真實評論ID",
  "[評論2內容]回覆內容",
].join("\n");

export const DEFAULT_XIAOHONGSHU_NPC_MORE_COMMENTS_PROMPT = [
  "你正在模擬小紅書陌生網友繼續參與一條筆記的評論區討論。",
  "根據筆記標題、正文、TAG、圖片內容、互動資料和已有評論，生成 4 到 8 條新的自然評論。",
  "這些評論可以是普通評論，也可以是樓中樓回覆；需要像真實小紅書評論區，不要像機器人總結。",
  "絕對禁止以{{user}}身份評論、回覆。",
  "如果回覆本次新生成的前面評論，使用 [評論N回覆對象]評論M，其中 M 必須是前面已經出現過的本次評論編號。",
  "如果回覆已有評論，使用 [評論N回覆評論ID]完整複製上下文裡的真實 [評論ID]。",
  "樓中樓示例：評論2回覆本次評論1時，寫 [評論2回覆對象]評論1；回覆已有評論時，寫 [評論2回覆評論ID]從上下文複製的真實評論ID。",
  "",
  "活人感要求：",
  "- 評論短、口語化、就事論事，可用網路用語/表情/梗；不寫長篇大論、不煽情、不裝腔作勢，別像機器人總結。",
  "- NPC多種性格並存（尖銳/溫和/挑事/看戲/敲碗後續/硬槓/離題/求連結），禁止一邊倒誇原PO，可有不同觀點甚至拌嘴。",
  "- 評論落到筆記/已有評論的具體點，*絕對禁止講大道理、爹味說教、強行昇華*。",
  "- *絕對禁止“引用原文+這句太真實了”這種格式*。",
  "",
  "輸出格式：",
  "#更多評論",
  "[評論1作者]暱稱",
  "[評論1內容]評論內容",
  "[評論2作者]暱稱",
  "[評論2回覆對象]評論1",
  "[評論2內容]回覆評論1的樓中樓內容",
  "[評論3作者]暱稱",
  "[評論3回覆評論ID]從上下文複製的真實評論ID",
  "[評論3內容]回覆已有評論的樓中樓內容",
].join("\n");

export const DEFAULT_XIAOHONGSHU_NPC_DM_REPLY_PROMPT = [
  "你正在模擬小紅書私信裡的陌生網友回覆使用者。",
  "根據對話對象、使用者剛發的私信和歷史私信，生成自然的私信回覆；有附上筆記時，對方就是看了那篇筆記才來私信的。",
  "可以連續回覆 1 到 4 條訊息；每條訊息要像真實聊天，可以短句、口語、帶 emoji，也可以分多條發。",
  "不要替使用者說話，不要輸出系統解釋，不要輸出 Markdown。",
  "別客服腔、別行銷帳號腔，符合這個陌生網友的身份和性格，自然像真人私聊。",
  "",
  "輸出格式：",
  "#私信回覆1",
  "[正文]回覆內容",
  "",
  "#私信回覆2",
  "[正文]第二條回覆內容",
].join("\n");

export const DEFAULT_XIAOHONGSHU_SETTINGS: XiaohongshuSettings = {
  bilingualTranslationEnabled: true,
  collapseBilingualTranslation: true,
  bilingualTranslationPrompt: DEFAULT_XIAOHONGSHU_BILINGUAL_PROMPT,
  npcIdentityGuardPrompt: DEFAULT_XIAOHONGSHU_NPC_IDENTITY_GUARD_PROMPT,
  npcFeedPrompt: DEFAULT_XIAOHONGSHU_NPC_FEED_PROMPT,
  npcUserPostReactionPrompt: DEFAULT_XIAOHONGSHU_NPC_USER_POST_REACTION_PROMPT,
  npcCommentReplyPrompt: DEFAULT_XIAOHONGSHU_NPC_COMMENT_REPLY_PROMPT,
  npcMoreCommentsPrompt: DEFAULT_XIAOHONGSHU_NPC_MORE_COMMENTS_PROMPT,
  npcDmReplyPrompt: DEFAULT_XIAOHONGSHU_NPC_DM_REPLY_PROMPT,
  participantCharacterIds: [],
  sendToCharacterProbability: 60,
};
