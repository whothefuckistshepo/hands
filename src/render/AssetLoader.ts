export interface LoadedAssets {
  pixelSky: HTMLImageElement | null;
  leftFront: HTMLImageElement | null;
  leftBack: HTMLImageElement | null;
  rightFront: HTMLImageElement | null;
  rightBack: HTMLImageElement | null;
  turnCircle: HTMLImageElement | null;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function loadGameAssets(): Promise<LoadedAssets> {
  const [pixelSky, leftFront, leftBack, rightFront, rightBack, turnCircle] =
    await Promise.all([
      loadImage('./assets/sprites/pixel_sky.png'),
      loadImage('./assets/sprites/left_hand_front.png'),
      loadImage('./assets/sprites/left_hand_back.png'),
      loadImage('./assets/sprites/right_hand_front.png'),
      loadImage('./assets/sprites/right_hand_back.png'),
      loadImage('./assets/sprites/turn_circle.png'),
    ]);

  return { pixelSky, leftFront, leftBack, rightFront, rightBack, turnCircle };
}
