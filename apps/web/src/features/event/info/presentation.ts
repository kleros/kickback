import { dominantColour } from "../model/eventDetails";

/** The main colour of a picture already on the page (same-origin through the image proxy), or null. */
export function imageColour(image: HTMLImageElement): string | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, 0, 0, 32, 32);
    return dominantColour(context.getImageData(0, 0, 32, 32).data);
  } catch {
    return null;
  }
}
