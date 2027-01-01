import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode, Ref } from "react";

import { createContext, useContext, useMemo, useRef, useState } from "react";

const ImageComparisonContext = createContext<
  { sliderPosition: number; setSliderPosition: (position: number) => void } | undefined
>(undefined);

const KEY_STEPS: Partial<Record<string, number>> = {
  ArrowLeft: -5,
  ArrowDown: -5,
  ArrowRight: 5,
  ArrowUp: 5,
  Home: -100,
  End: 100,
};

const clampPosition = (position: number) => Math.min(Math.max(position, 0), 100);

function ImageComparison({ children }: { children: ReactNode }) {
  const isDraggingRef = useRef(false);
  const [sliderPosition, setSliderPosition] = useState(50);
  const slider = useMemo(
    () => ({
      sliderPosition,
      setSliderPosition: (position: number) => setSliderPosition(clampPosition(position)),
    }),
    [sliderPosition],
  );

  const handleDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;

    const containerRect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - containerRect.left;

    slider.setSliderPosition((x / containerRect.width) * 100);
  };

  return (
    <ImageComparisonContext.Provider value={slider}>
      <div
        className="relative touch-pan-y overflow-hidden select-none"
        style={{ "--position": `${sliderPosition}%` } as CSSProperties}
        onPointerMove={handleDrag}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          isDraggingRef.current = true;
        }}
        onLostPointerCapture={() => {
          isDraggingRef.current = false;
        }}
      >
        {children}
      </div>
    </ImageComparisonContext.Provider>
  );
}

const ImageComparisonImage = ({ alt, src }: { alt: string; src: string }) => (
  <img
    src={src}
    alt={alt}
    draggable={false}
    className="absolute inset-0 h-full w-full object-cover [clip-path:inset(0_calc(100%_-_var(--position))_0_0)]"
  />
);

const ImageComparisonCanvas = ({ label, ref }: { label: string; ref: Ref<HTMLCanvasElement> }) => (
  <canvas
    ref={ref}
    role="img"
    aria-label={label}
    className="absolute inset-0 h-full w-full [clip-path:inset(0_calc(100%_-_var(--position))_0_0)]"
  />
);

const ImageComparisonSlider = ({ label }: { label: string }) => {
  const { sliderPosition, setSliderPosition } = useContext(ImageComparisonContext)!;

  const onKeyDown = (event: KeyboardEvent) => {
    const step = KEY_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    setSliderPosition(sliderPosition + step);
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(sliderPosition)}
      onKeyDown={onKeyDown}
      className="group absolute top-0 bottom-0 left-(--position) w-1 -translate-x-1/2 cursor-ew-resize bg-white shadow-md outline-none"
    >
      <span className="absolute top-1/2 left-1/2 size-6 -translate-1/2 border-2 border-white bg-black/50 shadow-md group-focus-visible:ring-3 group-focus-visible:ring-ring" />
    </div>
  );
};

export { ImageComparison, ImageComparisonCanvas, ImageComparisonImage, ImageComparisonSlider };
