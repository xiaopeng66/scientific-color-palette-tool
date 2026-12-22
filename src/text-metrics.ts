export function textUnits(text: string) {
  return [...text.normalize('NFKD')].reduce((length, character) => length + (/\p{Mark}/u.test(character) ? 0 : character === '\uFDFD' ? 7.5
    : /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/u.test(character) ? 1.3
    : /\p{Letter_Number}/u.test(character) ? 1.9
    : /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(character) ? 1.6 : /[^\x00-\x7F]/.test(character) ? 1.04
    : /[ il.:,]/.test(character) ? 0.34 : /[MWmw@%]/.test(character) ? 1.04 : /[A-Z]/.test(character) ? 0.8 : 0.62), 0);
}

export function textHeightUnits(text: string) {
  const marks = Math.max(0, ...(text.match(/\p{Mark}+/gu) ?? []).map(run => [...run].length));
  const tall = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[\uFB50-\uFDFF\uFE70-\uFEFF]/u.test(text);
  return Math.max(tall ? 2.55 : 1.22, marks > 1 ? 1.4 + marks * 0.4 : 0);
}
