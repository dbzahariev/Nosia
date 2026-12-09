// Conservative collection filter, not a complete personal-data detector.
// Reject the whole fragment rather than extracting pieces of an address/identifier.
export function sensitiveSuggestionFragment(text) {
  // A valid HEX color is grammar data, not an alphanumeric identifier.
  text = text.replace(/#[\da-f]{6}(?![\p{L}\p{N}])/giu, '');
  return /(?:[a-z]+:\/\/|www\.|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+|[\p{L}\p{N}-]+\.(?:[a-z]{2,})(?:\b|\/)|\+?\d[\d\s().-]{5,}\d|[\p{L}]+[\p{N}]+|[\p{N}]+[\p{L}]+|[\p{L}\p{N}]+_[\p{L}\p{N}_]+|[\da-f]{8}-[\da-f-]{9,}|(?:^|[^\p{L}])(?:ул|улица|бул|булевард|бл|жк|street|st|avenue|ave|road|rd|address|адрес|егн|лнч|iban|uuid|user_?id|id)(?=$|[^\p{L}]))/iu.test(text);
}

export function normalizeSuggestionTerm(term) {
  const normalized = term.normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ');
  const length = [...normalized].length;
  if (length < 2 || length > 50 || !/^\p{L}+$/u.test(normalized) ||
      !/^(?:\p{Script=Cyrillic}+|\p{Script=Latin}+)$/u.test(normalized) || sensitiveSuggestionFragment(term)) return null;
  return normalized;
}

// Mask before collection tokenization, retaining UTF-16 offsets for parser tokens.
// A sensitive line/clause is omitted in full, even if it contains ordinary words.
export function suggestionCollectionText(text) {
  return text.replace(/[^\n;]+/gu, fragment => sensitiveSuggestionFragment(fragment) ? ' '.repeat(fragment.length) : fragment);
}
