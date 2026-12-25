// Khoj ke shabd: grahak jo bolta / likhta hai (Hindi, Hinglish) -> catalog ke English shabd.
// Naya shabd: bas yahan ek line. Brand / product ke naam yahan nahi chahiye (wo aawaz se milaye jaate hain).

/** [catalog mein kya dhoondhna (koi ek mile), grahak ke shabd] */
const SYNONYMS = [
  [["urea"], "यूरिया युरिया yuria yooria uriya"],
  [["dap"], "डीएपी डीऐपी"],
  [["npk"], "एनपीके"],
  [["mop", "potash"], "एमओपी पोटाश potash"],
  [["fertilizer"], "खाद उर्वरक फर्टिलाइजर khad khaad urvarak fertiliser fertilizers fertilisers"],
  [["seed"], "बीज बीजों beej bij seeds"],
  [["cotton"], "कपास नरमा रुई कॉटन kapas narma"],
  [["maize", "corn"], "मक्का मक्की मकई makka makki corn"],
  [["mustard"], "सरसों सरसो राई sarson sarso"],
  [["wheat"], "गेहूं गेहूँ गेंहू gehu gehun"],
  [["paddy", "rice"], "धान चावल dhan chawal"],
  [["pesticide"], "दवा दवाई दवाइयां दवाइयाँ कीटनाशी पेस्टिसाइड dawa dawai davai medicine"],
  [["insecticide"], "कीटनाशक कीड़े कीड़ा कीड़ों कीट इल्ली keetnashak kitnashak kide keede keeda illi"],
  [["herbicide"], "खरपतवार खरपतवारनाशक शाकनाशी घास kharpatwar kharpatvar ghas weed weedicide"],
  [["fungicide"], "फफूंद फफूंदी फफूँद फफूंदनाशक फंगस fafund fungus"],
  [["growth"], "टॉनिक टानिक बढ़वार ग्रोथ tonic"],
  [["spray"], "स्प्रे स्प्रेयर sprayer sprayers छिड़काव फव्वारा"],
  [["battery"], "बैटरी batri"],
  [["seeder"], "सीडर बुवाई buwai"],
  [["saw"], "आरी aari"],
  [["equipment"], "मशीन औजार औज़ार उपकरण यंत्र machine auzar tools"],
  [["neem"], "नीम"],
  [["nano"], "नैनो नेनो"],
  [["liquid"], "लिक्विड तरल"],
  [["hybrid"], "हाइब्रिड संकर"],
];

/** Bolte waqt ke faltu shabd ("mujhe urea chahiye") */
const FILLERS =
  "मुझे मुझको हमें हमको चाहिए चाहिये दिखाओ दिखाइए दिखाएं दिखाएँ दिखा बताओ खोजो खोजें ढूंढो दो दीजिए देना का के की को में से है हैं वाला वाली वाले और एक कोई नाशक के लिए लिए " +
  "mujhe hume chahiye chaiye dikhao dikhaiye batao khojo dhundo do dena ka ke ki ko me mein se hai wala wali wale aur koi liye " +
  "show find search want need give please i the a an for of and some";

// Nukta (़) aur chandrabindu ke alag roop ek jaise: "कीड़े" = "कीड़े"
export const normalizeText = (text) =>
  String(text).normalize("NFD").replace(/\u093c/g, "").replace(/\u0901/g, "\u0902").normalize("NFC").toLowerCase();

export const synonyms = new Map(SYNONYMS.flatMap(([targets, words]) => normalizeText(words).split(/\s+/).map((w) => [w, targets])));
export const fillers = new Set(normalizeText(FILLERS).split(/\s+/));

/** Akshar alag-alag bole / likhe: "डी ए पी", "n p k" */
export const SPELLED = [
  [/(^|\s)(?:डी\s*[एऐ]\s*पी|d\s*a\s*p)(?=\s|$)/g, "$1dap"],
  [/(^|\s)(?:एन\s*पी\s*के|n\s*p\s*k)(?=\s|$)/g, "$1npk"],
  [/(^|\s)(?:एम\s*ओ\s*पी|m\s*o\s*p)(?=\s|$)/g, "$1mop"],
];
