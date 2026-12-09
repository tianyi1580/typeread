import { useEffect, useState } from "react";

export function useFontRevision(fontStack: string) {
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts?.load) return;

    const family = fontStack.split(",")[0].replace(/["']/g, "").trim();
    const handleLoad = (event: FontFaceSetLoadEvent) => {
      if (event.fontfaces.some((face) => face.family.replace(/["']/g, "").trim() === family)) {
        setRevision((previous) => previous + 1);
      }
    };

    // A subset can finish loading after the first render if the chapter contains accented text.
    fonts.addEventListener("loadingdone", handleLoad);
    void fonts.load(`400 16px "${family}"`).catch(() => undefined);
    return () => fonts.removeEventListener("loadingdone", handleLoad);
  }, [fontStack]);

  return revision;
}
