import type { Language, UiLocale } from "./types";

export const STRINGS = {
  en: {
    brand: "Metro All in One",
    tagline: "Pool an auto or park within 500 m of any Pune Metro station.",
    selectStation: "Select Metro station",
    poolAuto: "Pool an auto",
    poolAutoSub: "Share an auto with 2–3 riders, save at least 15%",
    parkNearMetro: "Park near Metro",
    parkNearMetroSub: "Verified driveways & lots within 500 m",
    driverView: "Driver console",
    stationControl: "Station Control",
    liveMap: "Live bus & metro map",
    listSpace: "List my space",
    findParking: "Find parking",
    whereTo: "Where are you heading?",
    tapMic: "Tap mic & speak in Marathi, Hindi or English",
    stopRecording: "Stop recording",
    orTypeDest: "Or type your destination…",
    stillOnTrain: "I'm still on the train",
    womenOnly: "Women-only pool",
    fromStation: "From station",
    toStation: "To station",
    findPool: "Find a pool",
    loadingGemini: "Checking with Gemini…",
    simulated: "Simulated",
    savedCounter: "₹ saved by commuters",
    poolsFormed: "Pools formed",
    waiting: "Finding co-riders…",
    matched: "Pool matched — confirming",
    booked: "Pool booked",
    completed: "Trip completed",
    bookSolo: "Take solo auto instead",
    keepWaiting: "Keep waiting for a pool",
    checkPlate: "Verify auto number plate",
    snapMeter: "Snap meter to split fare",
  },
  hi: {
    brand: "Metro All in One",
    tagline: "पुणे मेट्रो स्टेशन के 500 मी के भीतर ऑटो पूल करें या पार्क करें।",
    selectStation: "मेट्रो स्टेशन चुनें",
    poolAuto: "ऑटो पूल करें",
    poolAutoSub: "2–3 यात्रियों के साथ ऑटो साझा करें, कम से कम 15% बचाएं",
    parkNearMetro: "मेट्रो के पास पार्किंग",
    parkNearMetroSub: "500 मी के भीतर सुरक्षित पार्किंग स्लॉट",
    driverView: "ड्राइवर कंसोल",
    stationControl: "स्टेशन कंट्रोल",
    liveMap: "लाइव बस और मेट्रो मैप",
    listSpace: "अपनी जगह जोड़ें",
    findParking: "पार्किंग खोजें",
    whereTo: "आप कहाँ जाना चाहते हैं?",
    tapMic: "माइक दबाएं और मराठी, हिंदी या अंग्रेज़ी में बोलें",
    stopRecording: "रिकॉर्डिंग रोकें",
    orTypeDest: "या अपनी मंज़िल लिखें…",
    stillOnTrain: "मैं अभी ट्रेन में हूँ",
    womenOnly: "केवल महिला पूल",
    fromStation: "स्टेशन से",
    toStation: "स्टेशन तक",
    findPool: "पूल खोजें",
    loadingGemini: "Gemini जांच रहा है…",
    simulated: "सिम्युलेटेड",
    savedCounter: "यात्रियों की कुल बचत (₹)",
    poolsFormed: "बने हुए पूल",
    waiting: "सह-यात्री खोजे जा रहे हैं…",
    matched: "पूल मिल गया — पुष्टि हो रही है",
    booked: "पूल बुक हो गया",
    completed: "यात्रा पूरी हुई",
    bookSolo: "अकेले ऑटो लें",
    keepWaiting: "पूल की प्रतीक्षा जारी रखें",
    checkPlate: "ऑटो नंबर प्लेट जांचें",
    snapMeter: "किराया बांटने के लिए मीटर की फोटो लें",
  },
  mr: {
    brand: "Metro All in One",
    tagline: "कोणत्याही पुणे मेट्रो स्टेशनच्या 500 मी परिसरात ऑटो पूल करा किंवा पार्क करा.",
    selectStation: "मेट्रो स्टेशन निवडा",
    poolAuto: "ऑटो पूल करा",
    poolAutoSub: "2–3 प्रवाशांसोबत रिक्षा शेअर करा, किमान 15% वाचवा",
    parkNearMetro: "मेट्रोजवळ पार्किंग",
    parkNearMetroSub: "500 मी आत खात्रीशीर पार्किंग जागा",
    driverView: "रिक्षाचालक कन्सोल",
    stationControl: "स्टेशन कंट्रोल",
    liveMap: "लाईव्ह बस आणि मेट्रो नकाशा",
    listSpace: "माझी जागा नोंदवा",
    findParking: "पार्किंग शोधा",
    whereTo: "तुम्हाला कुठे जायचे आहे?",
    tapMic: "माईक दाबा आणि मराठी, हिंदी किंवा इंग्रजीत बोला",
    stopRecording: "रेकॉर्डिंग थांबवा",
    orTypeDest: "किंवा तुमचे ठिकाण टाईप करा…",
    stillOnTrain: "मी अजून ट्रेनमध्ये आहे",
    womenOnly: "फक्त महिलांसाठी पूल",
    fromStation: "स्टेशनवरून",
    toStation: "स्टेशनकडे",
    findPool: "पूल शोधा",
    loadingGemini: "Gemini तपासत आहे…",
    simulated: "सिम्युलेटेड",
    savedCounter: "प्रवाशांची बचत (₹)",
    poolsFormed: "तयार झालेले पूल",
    waiting: "सहप्रवासी शोधत आहोत…",
    matched: "पूल जुळला — खात्री करत आहोत",
    booked: "पूल बुक झाला",
    completed: "प्रवास पूर्ण झाला",
    bookSolo: "स्वतंत्र रिक्षा घ्या",
    keepWaiting: "पूलसाठी थांबा",
    checkPlate: "रिक्षा नंबर प्लेट तपासा",
    snapMeter: "भाडे विभागणीसाठी मीटरचा फोटो काढा",
  },
} as const;

export type StringKey = keyof typeof STRINGS.en;

export function t(locale: UiLocale, key: StringKey): string {
  const dict = STRINGS[locale] ?? STRINGS.en;
  return dict[key] ?? STRINGS.en[key];
}

export function languageToLocale(language?: Language | string | null): UiLocale {
  if (!language) return "en";
  const lower = language.toLowerCase();
  if (lower.includes("marathi") || lower.includes("मराठी") || lower === "mr") {
    return "mr";
  }
  if (lower.includes("hindi") || lower.includes("हिंदी") || lower === "hi") {
    return "hi";
  }
  return "en";
}

export function localeToLanguage(locale: UiLocale): Language {
  if (locale === "mr") return "Marathi";
  if (locale === "hi") return "Hindi";
  return "English";
}
