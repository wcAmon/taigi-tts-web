// Mandarin (華語) words that usually mean the text was not written in Taigi (台文). A heuristic for check(): a hit
// is a warning with a suggestion, never an error. Single characters are flagged only when they stand as a word of
// their own in the segmentation (不 alone, not 不過 / 不管; 要 alone, not 重要).
// Suggestions follow the MOE 推薦用字 where there is one. Left out because they are ordinary Taigi too (checked on the
// Common Voice + MOE 例句 sentences): 都 tō, 那 ná, 哪 ná, 喝 huah, 找 tsāu, 站 tsām, 跟 kin, 把 pé.
export const MANDARIN_CHARS = {
  "不": "毋／無／袂", "在": "佇", "他": "伊", "她": "伊", "它": "伊", "們": "阮／恁／怹", "要": "欲／愛",
  "沒": "無", "吃": "食", "說": "講", "很": "真／誠", "給": "予",
  "嗎": "敢…？／…無？", "睡": "睏", "玩": "𨑨迌",
};
export const MANDARIN_WORDS = {
  "不知道": "毋知影", "什麼": "啥物", "怎麼": "按怎", "怎麼樣": "按怎樣", "為什麼": "是按怎／哪會", "沒有": "無", "知道": "知影",
  "今天": "今仔日", "明天": "明仔載", "昨天": "昨昏", "早上": "早起", "晚上": "暗時", "現在": "這馬",
  "時候": "時陣", "喜歡": "佮意", "漂亮": "媠", "可愛": "古錐", "睡覺": "睏", "我們": "阮／咱", "你們": "恁",
  "他們": "怹", "這裡": "遮", "那裡": "遐", "哪裡": "佗位", "一起": "做伙", "謝謝": "多謝／勞力",
  "對不起": "歹勢／失禮", "孩子": "囡仔", "小孩": "囡仔", "不要": "毋通／莫", "不會": "袂", "不能": "袂使",
  "可以": "會使", "看到": "看著", "聽到": "聽著", "這樣": "按呢",
  "那樣": "按呢", "回家": "轉去厝",
};
