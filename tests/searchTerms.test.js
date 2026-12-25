// Khoj ki samajh: Hindi / Hinglish / boli hui baat -> catalog ke shabd (DB nahi chahiye)
import { test } from "node:test";
import assert from "node:assert/strict";
import { termGroups } from "../src/modules/cart/services/searchTerms.service.js";

const NAMES = `Neem Coated Urea|Nano DAP (Liquid)|NPK 10-26-26|Gromor MOP|Coragen Insecticide|Confidor Super|Targa Super|Bahubali (MRC 7918 BG II) Cotton
MRM 4066 Maize Hybrid|MRR 8040 Mustard Hybrid|Battery Knapsack Sprayer|Zanet|Zapac|Sixer|Weedmar Super|Godiwa Super|Decide|Conika|Sagarika Liquid
Bayer|IFFCO|Dhanuka|Mahyco|Fertilizers|Seeds|Pesticides|Insecticides|Herbicides|Fungicides|Plant Growth Regulators|Farming Equipment & Accessories`;
const WORDS = [...new Set(NAMES.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1))];
const cases = (list) => list.forEach(([said, expected]) => assert.deepEqual(termGroups(said, WORDS), expected, said));

test("Hindi aur Hinglish ke aam shabd, faltu shabd hata kar", () =>
  cases([
    ["यूरिया", [["urea"]]],
    ["मुझे यूरिया चाहिए", [["urea"]]],
    ["कपास का बीज", [["cotton"], ["seed"]]],
    ["kapas ka beej dikhao", [["cotton"], ["seed"]]],
    ["डीएपी खाद", [["dap"], ["fertilizer"]]],
    ["डी ए पी", [["dap"]]],
    ["n p k", [["npk"]]],
    ["कीड़े की दवाई", [["insecticide"], ["pesticide"]]],
    ["खरपतवार नाशक", [["herbicide"]]],
    ["स्प्रेयर", [["spray"]]],
    ["बैटरी स्प्रे मशीन", [["battery"], ["spray"], ["equipment"]]],
  ]));

test("product aur brand ke naam aawaz se", () =>
  cases([
    ["कोराजन", [["coragen"]]],
    ["कॉन्फिडोर सुपर", [["confidor"], ["super"]]],
    ["टार्गा", [["targa"]]],
    ["बाहुबली", [["bahubali"]]],
    ["बायर", [["bayer"]]],
    ["इफको", [["iffco"]]],
    ["धानुका", [["dhanuka"]]],
    ["वीडमार", [["weedmar"]]],
    ["सिक्सर", [["sixer"]]],
    ["डिसाइड", [["decide"]]],
    ["ज़ैपैक", [["zapac"]]],
    ["konfidor", [["confidor"]]],
  ]));

test("English pehle jaisa; anjaan shabd khoj khaali nahi karta; bekaar likha = kuch nahi", () =>
  cases([
    ["Urea", [["urea"]]],
    ["cotton seeds", [["cotton"], ["seed"]]],
    ["10-26-26", [["10"], ["26"]]],
    ["urea qwrtp", [["urea"]]],
    ["qwrtp", []],
    ["%_'\"", []],
    ["मुझे चाहिए", []],
  ]));
