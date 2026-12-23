const TRADE_PATTERN =
  /(carpenter|plumber|electrician|painter|labour|helper|mistri|karigar|मिस्त्री|कारगिर|बढ़ई|प्लंबर|इलेक्ट्रिशियन|बिजली|मजदूर|कारपेंटर|पेंटर|लेबर|हेल्पर|kaam|काम)/i;

const REGISTRATION_INTENT_PATTERN =
  /(register|registration|sign\s?up|join|judna|kaam chahiye|kaam dhund|work|naukri|job|रजिस्ट्रेशन|जुड़ना|जुड़वाना|काम चाहिए|काम चाहता|काम चाहती|काम ढूंढ|काम ढूँढ|काम दिख|बनना चाहता|बनना चाहती)/i;

/**
 * Detects worker-registration intent for the zero-LLM chat fast path.
 * Works for both Latin-script Hinglish and Devanagari Hindi prompts.
 */
export function isWorkerRegistrationIntent(message: string): boolean {
  const normalized = message.toLowerCase();
  return TRADE_PATTERN.test(normalized) && REGISTRATION_INTENT_PATTERN.test(normalized);
}
