export type SupportedLang = "hinglish" | "hi" | "bho" | "en";

export const LANG_LABELS: Record<SupportedLang, string> = {
  hinglish: "Hinglish",
  hi: "हिन्दी",
  bho: "भोजपुरी",
  en: "English",
};

type LocaleStrings = {
  greeting_customer: string;
  greeting_worker: string;
  placeholder: string;
  mic_label: string;
  speaker_label: string;
  send_label: string;
  booking_confirm: string;
  booking_cancel: string;
  error_503: string;
  direct_book_fallback: string;
  worker_action_1: string;
  worker_action_2: string;
  worker_action_3: string;
  worker_chip_register_label: string;
  worker_chip_register_msg: string;
  worker_chip_unavailable_label: string;
  worker_chip_unavailable_msg: string;
  worker_chip_available_label: string;
  worker_chip_available_msg: string;
  worker_category_prompt: (category: string) => string;
  worker_direct_form: string;
  auto_speak_on: string;
  auto_speak_off: string;
  auto_speak_title: string;
  worker_placeholder: string;
  mic_listening: string;
  mic_chrome_hint: string;
  mic_stop_label: string;
  mic_permission_hint: string;
  mic_no_speech_hint: string;
  mic_no_device_hint: string;
  mic_network_hint: string;
  mic_transcription_hint: string;
  mic_permission_nudge: string;
  mic_denied_title: string;
  mic_denied_step_1: string;
  mic_denied_step_2: string;
  mic_denied_retry: string;
  demo_slot_label: string;
  admin_link: string;
  status_memory: string;
  status_live: string;
  status_unconfigured: string;
  agent_steps: string;
  typing: string;
  freshness_confirmed: string;
  freshness_stale: string;
  fee_label: string;
  hold_label: string;
  balance_label: string;
  pay_on_visit: string;
  booking_ref: string;
  replay_badge: string;
  conflict_reason: string;
  backup_workers: string;
  book_backup: string;
  pick_worker: string;
  name_placeholder: string;
  mobile_placeholder: string;
  simulated_note: string;
  mic_unsupported: string;
  tts_unsupported: string;
  back: string;
  chowksetu_ai: string;
  worker_sahayak: string;
  mistri_dekho: string;
  hub_select: string;
  all_hubs: string;
  category_all: string;
  confirmed_bookings: string;
  fog_illness: string;
  fog_reason: string;
  illness_reason: string;
  important_reason: string;
  cancel_confirm: string;
  affected_bookings_note: string;
  similar_hub_question: string;
  create_new_hub: string;
  worker_step_name: string;
  worker_step_category: string;
  worker_step_mobile: string;
  worker_step_hub: string;
  worker_step_skills: string;
  worker_step_fee: string;
  worker_step_dates: string;
  worker_step_summary: string;
  save_button: string;
  next_button: string;
  worker_list_title: string;
  active_bookings: string;
  no_bookings: string;
  date_label: string;
  demo_advanced: string;
  idempotency_key_label: string;
  new_key_button: string;
  worker_unavailable_confirmed: string;
  worker_unavailable_for_date: string;
  worker_available_tomorrow: string;
  worker_unavailable_title: string;
  alternative_workers: string;
  no_alternatives: string;
  alt_same_worker: string;
  alt_backup_worker: string;
  quick_kal: string;
  quick_backup: string;
  booking_cancelled_title: string;
  booking_rescheduled_title: string;
  cancel_confirmed: string;
  reschedule_confirmed: string;
  cancelled_reason_label: string;
  rescheduled_from_label: string;
  rescheduled_to_label: string;
};

export const LOCALES: Record<SupportedLang, LocaleStrings> = {
  hinglish: {
    greeting_customer: "Namaste! Kya aapko kisi mistri ki zaroorat hai? Chowk/bazaar ka naam bataiye.",
    greeting_worker: "Namaste! Aap apna kaam yahan dekh sakte hain.",
    placeholder: "Yahan type karo...",
    mic_label: "Mic se bolo",
    speaker_label: "Sunne ke liye dabao",
    send_label: "Bhejo",
    booking_confirm: "Haan, Book Karo",
    booking_cancel: "Cancel",
    error_503: "AI abhi kaam nahi kar raha. Direct booking karo.",
    direct_book_fallback: "Mistri Dekho (Direct Book)",
    worker_action_1: "Mera Kaam Dekho",
    worker_action_2: "Naam Jodo / Update",
    worker_action_3: "Aaj Nahi Aa Sakta",
    worker_chip_register_label: "Register karo",
    worker_chip_register_msg: "Mera worker registration karna hai",
    worker_chip_unavailable_label: "Aaj unavailable",
    worker_chip_unavailable_msg: "Main aaj available nahi hoon",
    worker_chip_available_label: "Wapas available",
    worker_chip_available_msg: "Main wapas available hoon",
    worker_category_prompt: (category) => `Main ${category} ka kaam karta hoon`,
    worker_direct_form: "Direct worker form",
    auto_speak_on: "🔊 Awaaz ON",
    auto_speak_off: "🔇 Awaaz OFF",
    auto_speak_title: "Auto-speak worker replies",
    worker_placeholder: "Bolein ya yahan likhein...",
    mic_listening: "Sun raha hoon...",
    mic_chrome_hint: "Mic ke liye Chrome use karein",
    mic_stop_label: "Stop voice input",
    mic_permission_hint: "Mic permission chahiye. Browser settings mein mic allow karein.",
    mic_no_speech_hint: "Awaaz nahi suni. Dobara bolein.",
    mic_no_device_hint: "Mic nahi mila. Check karein ki mic laga hai.",
    mic_network_hint: "Network problem. Internet check karke dobara koshish karein.",
    mic_transcription_hint: "Awaaz samajh nahi aayi. Dobara koshish karein.",
    mic_permission_nudge: '🎤 Bolne ke liye upar "Allow" dabayein',
    mic_denied_title: "Mic permission band hai",
    mic_denied_step_1: "Upar i / 🔒 icon par tap karein",
    mic_denied_step_2: "🎤 Mic ko ON / Allow karein",
    mic_denied_retry: "Dobara koshish karein",
    demo_slot_label: "Demo Slot",
    admin_link: "Admin Desk",
    status_memory: "Memory Demo",
    status_live: "Live",
    status_unconfigured: "Setup Needed",
    agent_steps: "Agent Steps",
    typing: "Likh raha hai...",
freshness_confirmed: "Verified today",
   freshness_stale: "Needs check",
    fee_label: "Fee",
    hold_label: "Hold",
    balance_label: "Balance",
    pay_on_visit: "Pay full on visit",
    booking_ref: "Booking Ref",
    replay_badge: "Same Booking Shown Again",
    conflict_reason: "Slot conflict",
    backup_workers: "Backup Workers (Same Hub)",
    book_backup: "Book Backup",
    pick_worker: "Pick This Worker",
    name_placeholder: "Aapka naam",
    mobile_placeholder: "Mobile number",
    simulated_note: "Payment is simulated (demo only)",
    mic_unsupported: "Voice input not supported on this browser",
    tts_unsupported: "Read-aloud not supported",
    back: "Back",
    chowksetu_ai: "ChowkSetu AI",
    worker_sahayak: "Worker Sahayak",
    mistri_dekho: "Mistri Dekho",
    hub_select: "Chowk chuno",
    all_hubs: "Sab chowk",
    category_all: "Sab category",
    confirmed_bookings: "Confirmed Bookings",
    fog_illness: "Kohra / Illness",
    fog_reason: "Kohra / Fog",
    illness_reason: "Tabiyat Kharab",
    important_reason: "Zaroori Kaam",
    cancel_confirm: "Haan, Aaj Cancel Karo",
    affected_bookings_note: "Admin ko alert chala gaya — customer se pooch kar hi naya worker fix hoga.",
    similar_hub_question: "Kya yeh chowk sahi hai?",
    create_new_hub: "Naya chowk banao",
    worker_step_name: "Aapka naam kya hai?",
    worker_step_category: "Kaam ki category chuno:",
    worker_step_mobile: "Mobile number:",
    worker_step_hub: "Chowk ka naam:",
    worker_step_skills: "Skills / Experience:",
    worker_step_fee: "Fee & Hold (default ₹0 hold = pay full on visit):",
    worker_step_dates: "Dates & Slots (comma-separated):",
    worker_step_summary: "Confirm details:",
    save_button: "Save Karo",
    next_button: "Aage",
    worker_list_title: "Aapka Kaam",
    active_bookings: "Active Bookings",
    no_bookings: "No bookings",
    date_label: "Date",
    demo_advanced: "Demo / Advanced",
    idempotency_key_label: "Idempotency Key",
    new_key_button: "New Key",
    worker_unavailable_confirmed: "Marked Unavailable",
    worker_unavailable_for_date: "Aaj ({date}) ke liye unavailable mark ho gaya hai",
    worker_available_tomorrow: "Kal aap available rahenge.",
    worker_unavailable_title: "Worker Unavailable",
    alternative_workers: "Alternatives",
    no_alternatives: "Koi alternative nahi mila — koi aur date, hub ya category try karo.",
    alt_same_worker: "Same worker, next day",
    alt_backup_worker: "Backup",
    quick_kal: "Kal",
    quick_backup: "Backup",
    booking_cancelled_title: "Booking Cancelled",
    booking_rescheduled_title: "Booking Rescheduled",
    cancel_confirmed: "Cancel ho gaya",
    reschedule_confirmed: "Naye slot par shift ho gaya",
    cancelled_reason_label: "Reason",
    rescheduled_from_label: "From",
    rescheduled_to_label: "To",
  },
  hi: {
    greeting_customer: "नमस्ते! क्या आपको किसी मिस्त्री की ज़रूरत है? चौक/बाज़ार का नाम बताइए।",
    greeting_worker: "नमस्ते! आप अपना काम यहाँ देख सकते हैं।",
    placeholder: "यहाँ टाइप करें...",
    mic_label: "माइक से बोलें",
    speaker_label: "सुनने के लिए दबाएं",
    send_label: "भेजें",
    booking_confirm: "हाँ, बुक करें",
    booking_cancel: "रद्द करें",
    error_503: "AI अभी काम नहीं कर रहा। डायरेक्ट बुकिंग करें।",
    direct_book_fallback: "मिस्त्री देखें (Direct Book)",
    worker_action_1: "मेरा काम देखें",
    worker_action_2: "नाम जोड़ें / अपडेट",
    worker_action_3: "आज नहीं आ सकता",
    worker_chip_register_label: "रजिस्टर करें",
    worker_chip_register_msg: "मेरा वर्कर रजिस्ट्रेशन करना है",
    worker_chip_unavailable_label: "आज उपलब्ध नहीं",
    worker_chip_unavailable_msg: "मैं आज उपलब्ध नहीं हूँ",
    worker_chip_available_label: "वापस उपलब्ध",
    worker_chip_available_msg: "मैं वापस उपलब्ध हूँ",
    worker_category_prompt: (category) => `मैं ${category} का काम करता हूँ`,
    worker_direct_form: "सीधे फॉर्म भरें",
    auto_speak_on: "🔊 आवाज़ चालू",
    auto_speak_off: "🔇 आवाज़ बंद",
    auto_speak_title: "जवाब अपने आप बोलकर सुनाएँ",
    worker_placeholder: "बोलें या यहाँ लिखें...",
    mic_listening: "सुन रहा हूँ...",
    mic_chrome_hint: "माइक के लिए Chrome इस्तेमाल करें",
    mic_stop_label: "वॉइस इनपुट रोकें",
    mic_permission_hint: "माइक की अनुमति चाहिए। ब्राउज़र सेटिंग्स में माइक की अनुमति दें।",
    mic_no_speech_hint: "आवाज़ नहीं सुनाई दी। दोबारा बोलें।",
    mic_no_device_hint: "माइक नहीं मिला। जांचें कि माइक लगा है।",
    mic_network_hint: "नेटवर्क समस्या है। इंटरनेट जांचकर दोबारा कोशिश करें।",
    mic_transcription_hint: "आवाज़ समझ नहीं आई। दोबारा कोशिश करें।",
    mic_permission_nudge: '🎤 बोलने के लिए ऊपर "Allow" दबाएं',
    mic_denied_title: "माइक की अनुमति बंद है",
    mic_denied_step_1: "ऊपर i / 🔒 आइकन पर टैप करें",
    mic_denied_step_2: "🎤 माइक को ON / Allow करें",
    mic_denied_retry: "दोबारा कोशिश करें",
    demo_slot_label: "Demo Slot",
    admin_link: "Admin Desk",
    status_memory: "Memory Demo",
    status_live: "Live",
    status_unconfigured: "Setup Needed",
    agent_steps: "Agent Steps",
    typing: "लिख रहा है...",
    freshness_confirmed: "आज कन्फर्म",
    freshness_stale: "चेक ज़रूरी",
    fee_label: "फीस",
    hold_label: "होल्ड",
    balance_label: "बैलेंस",
    pay_on_visit: "पूरी फीस विज़िट पर",
    booking_ref: "बुकिंग रेफ",
    replay_badge: "Same Booking Shown Again",
    conflict_reason: "Slot conflict",
    backup_workers: "बैकअप वर्कर (Same Hub)",
    book_backup: "बैकअप बुक करें",
    pick_worker: "यह वर्कर चुनें",
    name_placeholder: "आपका नाम",
    mobile_placeholder: "मोबाइल नंबर",
    simulated_note: "पेमेंट सिम्युलेटेड है (डेमो)",
    mic_unsupported: "वॉइस इनपुट सपोर्ट नहीं",
    tts_unsupported: "रीड-अलाउड सपोर्ट नहीं",
    back: "वापस",
    chowksetu_ai: "ChowkSetu AI",
    worker_sahayak: "Worker Sahayak",
    mistri_dekho: "मिस्त्री देखें",
    hub_select: "चौक चुनें",
    all_hubs: "सभी चौक",
    category_all: "सभी category",
    confirmed_bookings: "Confirmed Bookings",
    fog_illness: "कोहरा / बीमारी",
    fog_reason: "कोहरा / Fog",
    illness_reason: "तबीयत खराब",
    important_reason: "ज़रूरी काम",
    cancel_confirm: "हाँ, आज रद्द करें",
    affected_bookings_note: "Admin को alert भेज दिया — customer से पूछ कर नया worker fix होगा।",
    similar_hub_question: "क्या यह चौक सही है?",
    create_new_hub: "नया चौक बनाएं",
    worker_step_name: "आपका नाम क्या है?",
    worker_step_category: "काम की category चुनें:",
    worker_step_mobile: "मोबाइल नंबर:",
    worker_step_hub: "चौक का नाम:",
    worker_step_skills: "Skills / Experience:",
    worker_step_fee: "फीस & होल्ड (default ₹0 होल्ड = पूरी फीस विज़िट पर):",
    worker_step_dates: "Dates & Slots (comma-separated):",
    worker_step_summary: "Details confirm करें:",
    save_button: "Save करें",
    next_button: "आगे",
    worker_list_title: "आपका काम",
    active_bookings: "Active Bookings",
    no_bookings: "कोई booking नहीं",
    date_label: "तारीख",
    demo_advanced: "Demo / Advanced",
    idempotency_key_label: "Idempotency Key",
    new_key_button: "New Key",
    worker_unavailable_confirmed: "अनुपलब्ध चिह्नित किया गया",
    worker_unavailable_for_date: "{date} के लिए अनुपलब्ध चिह्नित किया गया है",
    worker_available_tomorrow: "कल आप उपलब्ध रहेंगे।",
    worker_unavailable_title: "वर्कर उपलब्ध नहीं",
    alternative_workers: "विकल्प",
    no_alternatives: "कोई विकल्प नहीं मिला — दूसरी तारीख, हब या कैटेगरी आज़माएँ।",
    alt_same_worker: "समान वर्कर, अगला दिन",
    alt_backup_worker: "बैकअप",
    quick_kal: "कल",
    quick_backup: "बैकअप",
    booking_cancelled_title: "बुकिंग रद्द",
    booking_rescheduled_title: "बुकिंग पुनर्निर्धारित",
    cancel_confirmed: "रद्द कर दिया गया",
    reschedule_confirmed: "नए स्लॉट पर स्थानांतरित कर दिया गया",
    cancelled_reason_label: "कारण",
    rescheduled_from_label: "से",
    rescheduled_to_label: "को",
  },
  bho: {
    greeting_customer: "प्रणाम! का राउर के कवनो मिस्तरी चाही? चौक/बजार के नाँव बताईं।",
    greeting_worker: "प्रणाम! राउर अपन काम इहाँ देख सकत बानी।",
    placeholder: "इहाँ टाइप करीं...",
    mic_label: "माइक से बोलीं",
    speaker_label: "सुने खातिर दबाईं",
    send_label: "भेजीं",
    booking_confirm: "हँ, बुक करीं",
    booking_cancel: "रद्द करीं",
    error_503: "AI अभिन काम ना कर रहल बा। डायरेक्ट बुकिंग करीं।",
    direct_book_fallback: "मिस्तरी देखीं (Direct Book)",
    worker_action_1: "हमार काम देखीं",
    worker_action_2: "नाँव जोड़ीं / Update",
    worker_action_3: "आज ना आ सकत बानी",
    worker_chip_register_label: "रजिस्टर करीं",
    worker_chip_register_msg: "हमरा वर्कर रजिस्ट्रेशन करे के बा",
    worker_chip_unavailable_label: "आज उपलब्ध नइखी",
    worker_chip_unavailable_msg: "हम आज उपलब्ध नइखी",
    worker_chip_available_label: "फेर से उपलब्ध",
    worker_chip_available_msg: "हम फेर से उपलब्ध बानी",
    worker_category_prompt: (category) => `हम ${category} के काम करेनी`,
    worker_direct_form: "सीधे फॉर्म भरीं",
    auto_speak_on: "🔊 आवाज चालू",
    auto_speak_off: "🔇 आवाज बंद",
    auto_speak_title: "जवाब अपने आप बोल के सुनाई",
    worker_placeholder: "बोलीं या इहाँ लिखीं...",
    mic_listening: "सुनत बानी...",
    mic_chrome_hint: "माइक खातिर Chrome इस्तेमाल करीं",
    mic_stop_label: "आवाज बंद करीं",
    mic_permission_hint: "माइक के अनुमति चाहीं। ब्राउज़र सेटिंग में माइक के इजाजत दीं।",
    mic_no_speech_hint: "आवाज सुनाई ना दिहल। फेर से बोलीं।",
    mic_no_device_hint: "माइक ना मिलल। देखीं कि माइक लागल बा।",
    mic_network_hint: "नेटवर्क के दिक्कत बा। इंटरनेट देख के फेर कोशिश करीं।",
    mic_transcription_hint: "आवाज समझ ना आइल। फेर कोशिश करीं।",
    mic_permission_nudge: '🎤 बोले खातिर ऊपर "Allow" दबाईं',
    mic_denied_title: "माइक के अनुमति बंद बा",
    mic_denied_step_1: "ऊपर i / 🔒 आइकन पर टैप करीं",
    mic_denied_step_2: "🎤 माइक के ON / Allow करीं",
    mic_denied_retry: "फेर कोशिश करीं",
    demo_slot_label: "Demo Slot",
    admin_link: "Admin Desk",
    status_memory: "Memory Demo",
    status_live: "Live",
    status_unconfigured: "Setup Needed",
    agent_steps: "Agent Steps",
    typing: "लिख रहल बा...",
    freshness_confirmed: "आज confirm",
    freshness_stale: "चेक जरूरी",
    fee_label: "फीस",
    hold_label: "होल्ड",
    balance_label: "बाकी",
    pay_on_visit: "पूरा फीस विज़िट पर",
    booking_ref: "बुकिंग रेफ",
    replay_badge: "Same Booking Shown Again",
    conflict_reason: "Slot conflict",
    backup_workers: "बैकअप वर्कर (Same Hub)",
    book_backup: "बैकअप बुक करीं",
    pick_worker: "ई वर्कर चुनीं",
    name_placeholder: "राउर नाँव",
    mobile_placeholder: "मोबाइल नंबर",
    simulated_note: "पेमेंट simulated बा (डेमो)",
    mic_unsupported: "वॉइस इनपुट support ना बा",
    tts_unsupported: "रीड-अलाउड support ना बा",
    back: "वापस",
    chowksetu_ai: "ChowkSetu AI",
    worker_sahayak: "Worker Sahayak",
    mistri_dekho: "मिस्तरी देखीं",
    hub_select: "चौक चुनीं",
    all_hubs: "सगरी चौक",
    category_all: "सगरी category",
    confirmed_bookings: "Confirmed Bookings",
    fog_illness: "कोहरा / बेमारी",
    fog_reason: "कोहरा / Fog",
    illness_reason: "तबीयत खराब",
    important_reason: "जरूरी काम",
    cancel_confirm: "हँ, आज cancel करीं",
    affected_bookings_note: "Admin के alert चल गइल — customer से पूछ के नया worker fix होई।",
    similar_hub_question: "का ई चौक सही बा?",
    create_new_hub: "नया चौक बनाईं",
    worker_step_name: "राउर नाँव का बा?",
    worker_step_category: "काम के category चुनीं:",
    worker_step_mobile: "मोबाइल नंबर:",
    worker_step_hub: "चौक के नाँव:",
    worker_step_skills: "Skills / Experience:",
    worker_step_fee: "फीस & होल्ड (default ₹0 होल्ड = पूरा फीस विज़िट पर):",
    worker_step_dates: "Dates & Slots (comma-separated):",
    worker_step_summary: "Details confirm करीं:",
    save_button: "Save करीं",
    next_button: "आगे",
    worker_list_title: "राउर काम",
    active_bookings: "Active Bookings",
    no_bookings: "कवनो booking ना बा",
    date_label: "तारीख",
    demo_advanced: "Demo / Advanced",
    idempotency_key_label: "Idempotency Key",
    new_key_button: "New Key",
    worker_unavailable_confirmed: "Unavailable Mark",
    worker_unavailable_for_date: "{date} ke liye unavailable mark hoi ba",
    worker_available_tomorrow: "Kal ra hun available baani.",
    worker_unavailable_title: "Worker Available नहीं",
    alternative_workers: "Vikalp",
    no_alternatives: "Koi vikalp nahi mila — aur ke date, hub ab category try kare.",
    alt_same_worker: "Ek hi worker, agla din",
    alt_backup_worker: "Backup",
    quick_kal: "Kal",
    quick_backup: "Backup",
    booking_cancelled_title: "Booking Cancelled",
    booking_rescheduled_title: "Booking Rescheduled",
    cancel_confirmed: "Cancel hoi ba",
    reschedule_confirmed: "Naye slot par shift hoi ba",
    cancelled_reason_label: "Reason",
    rescheduled_from_label: "From",
    rescheduled_to_label: "To",
  },
  en: {
    greeting_customer: "Hello! Need help finding a worker? Tell us your market hub/chowk name.",
    greeting_worker: "Hello! You can view your work here.",
    placeholder: "Type here...",
    mic_label: "Speak with mic",
    speaker_label: "Tap to hear",
    send_label: "Send",
    booking_confirm: "Yes, Book Now",
    booking_cancel: "Cancel",
    error_503: "AI is unavailable. Try direct booking.",
    direct_book_fallback: "Browse Workers (Direct Book)",
    worker_action_1: "View My Work",
    worker_action_2: "Add / Update Profile",
    worker_action_3: "Mark Unavailable Today",
    worker_chip_register_label: "Register",
    worker_chip_register_msg: "I want to register as a worker",
    worker_chip_unavailable_label: "Unavailable today",
    worker_chip_unavailable_msg: "I am unavailable today",
    worker_chip_available_label: "Available again",
    worker_chip_available_msg: "I am available again",
    worker_category_prompt: (category) => `I work as a ${category}`,
    worker_direct_form: "Direct worker form",
    auto_speak_on: "🔊 Voice ON",
    auto_speak_off: "🔇 Voice OFF",
    auto_speak_title: "Auto-speak worker replies",
    worker_placeholder: "Speak or type here...",
    mic_listening: "Listening...",
    mic_chrome_hint: "Use Chrome for mic input",
    mic_stop_label: "Stop voice input",
    mic_permission_hint: "Microphone permission needed. Allow mic access in browser settings.",
    mic_no_speech_hint: "No voice detected. Please try speaking again.",
    mic_no_device_hint: "No microphone found. Check that your mic is connected.",
    mic_network_hint: "Network error. Check your internet and try again.",
    mic_transcription_hint: "Could not transcribe audio. Please try again.",
    mic_permission_nudge: '🎤 To speak, tap "Allow" above',
    mic_denied_title: "Microphone permission is blocked",
    mic_denied_step_1: "Tap the i / 🔒 icon above",
    mic_denied_step_2: "🎤 Turn ON / Allow the mic",
    mic_denied_retry: "Try again",
    demo_slot_label: "Demo Slot",
    admin_link: "Admin Desk",
    status_memory: "Memory Demo",
    status_live: "Live",
    status_unconfigured: "Setup Needed",
    agent_steps: "Agent Steps",
    typing: "Typing...",
freshness_confirmed: "Verified today",
   freshness_stale: "Needs check",
    fee_label: "Fee",
    hold_label: "Hold",
    balance_label: "Balance",
    pay_on_visit: "Pay full on visit",
    booking_ref: "Booking Ref",
    replay_badge: "Same Booking Shown Again",
    conflict_reason: "Slot conflict",
    backup_workers: "Backup Workers (Same Hub)",
    book_backup: "Book Backup",
    pick_worker: "Pick This Worker",
    name_placeholder: "Your name",
    mobile_placeholder: "Mobile number",
    simulated_note: "Payment is simulated (demo only)",
    mic_unsupported: "Voice input not supported on this browser",
    tts_unsupported: "Read-aloud not supported",
    back: "Back",
    chowksetu_ai: "ChowkSetu AI",
    worker_sahayak: "Worker Assistant",
    mistri_dekho: "Browse Workers",
    hub_select: "Select hub",
    all_hubs: "All hubs",
    category_all: "All categories",
    confirmed_bookings: "Confirmed Bookings",
    fog_illness: "Fog / Illness",
    fog_reason: "Fog",
    illness_reason: "Illness",
    important_reason: "Urgent Work",
    cancel_confirm: "Yes, Cancel Today",
    affected_bookings_note: "Admin has been alerted — a new worker will be assigned after confirming with the customer.",
    similar_hub_question: "Is this the right hub?",
    create_new_hub: "Create new hub",
    worker_step_name: "What is your name?",
    worker_step_category: "Select work category:",
    worker_step_mobile: "Mobile number:",
    worker_step_hub: "Hub name:",
    worker_step_skills: "Skills / Experience:",
    worker_step_fee: "Fee & Hold (default ₹0 hold = pay full on visit):",
    worker_step_dates: "Dates & Slots (comma-separated):",
    worker_step_summary: "Confirm details:",
    save_button: "Save",
    next_button: "Next",
    worker_list_title: "Your Work",
    active_bookings: "Active Bookings",
    no_bookings: "No bookings",
    date_label: "Date",
    demo_advanced: "Demo / Advanced",
    idempotency_key_label: "Idempotency Key",
    new_key_button: "New Key",
    worker_unavailable_confirmed: "Marked Unavailable",
    worker_unavailable_for_date: "Marked unavailable for {date}",
    worker_available_tomorrow: "You will be available tomorrow.",
    worker_unavailable_title: "Worker Unavailable",
    alternative_workers: "Alternatives",
    no_alternatives: "No alternatives found — try another date, hub, or category.",
    alt_same_worker: "Same worker, next day",
    alt_backup_worker: "Backup",
    quick_kal: "Tomorrow",
    quick_backup: "Backup",
    booking_cancelled_title: "Booking Cancelled",
    booking_rescheduled_title: "Booking Rescheduled",
    cancel_confirmed: "Cancelled",
    reschedule_confirmed: "Rescheduled to new slot",
    cancelled_reason_label: "Reason",
    rescheduled_from_label: "From",
    rescheduled_to_label: "To",
  },
};

export function humanizeCategory(cat: string, lang: SupportedLang = "hinglish"): string {
  const labels: Record<string, Record<SupportedLang, string>> = {
    electrician: {
      hinglish: "Bijli / Electrician",
      hi: "बिजली / Electrician",
      bho: "बिजली / Electrician",
      en: "Electrician",
    },
    plumber: {
      hinglish: "Pani / Plumber",
      hi: "पानी / Plumber",
      bho: "पानी / Plumber",
      en: "Plumber",
    },
    carpenter: {
      hinglish: "Badhai / Carpenter",
      hi: "बढ़ई / Carpenter",
      bho: "बढ़ई / Carpenter",
      en: "Carpenter",
    },
    painter: {
      hinglish: "Painter",
      hi: "पेंटर",
      bho: "पेंटर",
      en: "Painter",
    },
    labour_helper: {
      hinglish: "Helper",
      hi: "मदद करने वाला",
      bho: "मदद करे वाला",
      en: "Helper",
    },
  };
  return labels[cat]?.[lang] ?? cat;
}

export function formatShortDate(ymd: string): string {
  // Pure string parse: "2026-12-18" -> "18 Dec"
  const parts = ymd.split("-");
  if (parts.length !== 3) return ymd;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const month = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  return `${day} ${months[month] ?? ""}`;
}

export function formatTime12h(hhmm: string): string {
  // "19:00" -> "7:00 PM"
  const parts = hhmm.split(":");
  if (parts.length !== 2) return hhmm;
  let hour = parseInt(parts[0], 10);
  const min = parts[1];
  const ampm = hour >= 12 ? "PM" : "AM";
  if (hour > 12) hour -= 12;
  if (hour === 0) hour = 12;
  return `${hour}:${min} ${ampm}`;
}

export function getHubDisplayName(
  hubId: string,
  hubs: { hub_id: string; display_name: string }[]
): string {
  return hubs.find((h) => h.hub_id === hubId)?.display_name ?? hubId;
}

export function buildAvatarInitials(name: string): string {
  return name
    .split(/\s+/)
    .map((p) => p.charAt(0).toUpperCase())
    .slice(0, 2)
    .join("");
}

export function getAvatarColorClass(name: string): string {
  // Deterministic muted color based on name hash
  const hash = name.split("").reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const colors = [
    "bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300",
    "bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300",
    "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300",
    "bg-purple-100 dark:bg-purple-900/30 text-purple-800 dark:text-purple-300",
    "bg-rose-100 dark:bg-rose-900/30 text-rose-800 dark:text-rose-300",
  ];
  return colors[hash % colors.length] ?? colors[0];
}
