"use strict";

// Display labels only. Model/API phoneme IDs and reference alignments stay intact.
const KoreanPhones = (() => {
  const labels = {
    "<blank>": "CTC 빈 기호",
    k0: "ㄱ", kk: "ㄲ", nn: "ㄴ", t0: "ㄷ", tt: "ㄸ", rr: "ㄹ", mm: "ㅁ",
    p0: "ㅂ", pp: "ㅃ", s0: "ㅅ", ss: "ㅆ", c0: "ㅈ", cc: "ㅉ", ch: "ㅊ",
    kh: "ㅋ", th: "ㅌ", ph: "ㅍ", h0: "ㅎ", aa: "ㅏ", qq: "ㅐ", ya: "ㅑ",
    yq: "ㅒ", vv: "ㅓ", ee: "ㅔ", yv: "ㅕ", ye: "ㅖ", oo: "ㅗ", wa: "ㅘ",
    wq: "ㅙ", wo: "ㅚ", yo: "ㅛ", uu: "ㅜ", wv: "ㅝ", we: "ㅞ", wi: "ㅟ",
    yu: "ㅠ", xx: "ㅡ", xi: "ㅢ", ii: "ㅣ", kf: "ㄱ(받침)", nf: "ㄴ(받침)",
    tf: "ㄷ(받침)", ll: "ㄹ(받침)", mf: "ㅁ(받침)", pf: "ㅂ(받침)", ng: "ㅇ(받침)",
  };
  const label = (phone, missing = "∅") => phone == null || phone === "" ? missing : labels[phone] || String(phone);
  const detail = phone => phone == null || phone === "" ? "음소 없음" : `${label(phone)} · 원래 기호: ${phone}`;
  return Object.freeze({label, detail});
})();
