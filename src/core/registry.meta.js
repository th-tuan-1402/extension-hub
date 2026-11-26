import core from "./meta.js";
import store from "../modules/store/meta.js";
import furigana from "../modules/furigana/meta.js";
import annotate from "../modules/annotate/meta.js";
import ipa from "../modules/ipa/meta.js";
import mazii from "../modules/mazii/meta.js";
import translate from "../modules/translate/meta.js";
import capture from "../modules/capture/meta.js";
import imagelink from "../modules/imagelink/meta.js";
import highlight from "../modules/highlight/meta.js";
import vocab from "../modules/vocab/meta.js";
import notes from "../modules/notes/meta.js";
import review from "../modules/review/meta.js";
import focus from "../modules/focus/meta.js";
import aibridge from "../modules/aibridge/meta.js";

export const META = Object.fromEntries([core, store, furigana, annotate, ipa, mazii, translate, capture, imagelink, highlight, vocab, notes, review, focus, aibridge].map((m) => [m.id, m]));
export const MODULE_IDS = ["store", "furigana", "annotate", "ipa", "mazii", "translate", "capture", "imagelink", "highlight", "vocab", "notes", "review", "focus", "aibridge"];
