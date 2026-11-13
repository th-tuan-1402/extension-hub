// Offscreen side of the focus module: the ambient sound engine (sound.js) and the phase chime.
import { play, stop, state, chime } from "./sound.js";

export default {
  handlers: { play, stop, state, chime },
};
