// Offscreen page: clipboard write (reason CLIPBOARD) when the tab itself could not copy.
export default {
  handlers: {
    copy({ text }) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (!ok) throw new Error("không chép được vào clipboard");
      return true;
    },
  },
};
