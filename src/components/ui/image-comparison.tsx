import type { MotionStyle, MotionValue, SpringOptions } from "motion/react";
import type { KeyboardEvent, MouseEvent, ReactNode, TouchEvent } from "react";

import { cn } from "cn";
import { motion, useMotionValue, useSpring, useTransform } from "motion/react";
import { createContext, useContext, useState } from "react";

const ImageComparisonContext = createContext<
  | {
      sliderPosition: number;
      setSliderPosition: (pos: number) => void;
      motionSliderPosition: MotionValue<number>;
    }
  | undefined
>(undefined);

export type ImageComparisonProps = {
  children: ReactNode;
  className?: string;
  enableHover?: boolean;
  springOptions?: SpringOptions;
};

const KEY_STEPS: Partial<Record<string, number>> = {
  ArrowLeft: -5,
  ArrowDown: -5,
  ArrowRight: 5,
  ArrowUp: 5,
  Home: -100,
  End: 100,
};

const clampPosition = (position: number) => Math.min(Math.max(position, 0), 100);

const DEFAULT_SPRING_OPTIONS = {
  bounce: 0,
  duration: 0,
};

function ImageComparison({
  children,
  className,
  enableHover,
  springOptions,
}: ImageComparisonProps) {
  const [isDragging, setIsDragging] = useState(false);
  const motionValue = useMotionValue(50);
  const motionSliderPosition = useSpring(motionValue, springOptions ?? DEFAULT_SPRING_OPTIONS);
  const [sliderPosition, setSliderPosition] = useState(50);

  const handleDrag = (event: MouseEvent | TouchEvent) => {
    if (!isDragging && !enableHover) return;

    const point = "touches" in event ? event.touches[0] : event;
    if (!point) return;

    const containerRect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = point.clientX - containerRect.left;

    move((x / containerRect.width) * 100);
  };

  const move = (position: number) => {
    const percentage = clampPosition(position);
    motionValue.set(percentage);
    setSliderPosition(percentage);
  };

  return (
    <ImageComparisonContext.Provider
      value={{ sliderPosition, setSliderPosition: move, motionSliderPosition }}
    >
      <div
        className={cn(
          "relative touch-pan-y overflow-hidden select-none",
          enableHover && "cursor-ew-resize",
          className,
        )}
        onMouseMove={handleDrag}
        onMouseDown={() => !enableHover && setIsDragging(true)}
        onMouseUp={() => !enableHover && setIsDragging(false)}
        onMouseLeave={() => !enableHover && setIsDragging(false)}
        onTouchMove={handleDrag}
        onTouchStart={() => !enableHover && setIsDragging(true)}
        onTouchEnd={() => !enableHover && setIsDragging(false)}
      >
        {children}
      </div>
    </ImageComparisonContext.Provider>
  );
}

const ImageComparisonImage = ({
  className,
  alt,
  src,
  position,
}: {
  className?: string;
  alt: string;
  src: string;
  position: "left" | "right";
}) => {
  const { motionSliderPosition } = useContext(ImageComparisonContext)!;
  const leftClipPath = useTransform(motionSliderPosition, (value) => `inset(0 0 0 ${value}%)`);
  const rightClipPath = useTransform(
    motionSliderPosition,
    (value) => `inset(0 ${100 - value}% 0 0)`,
  );

  return (
    <motion.img
      src={src}
      alt={alt}
      draggable={false}
      className={cn(
        "absolute inset-0 h-full w-full object-cover [clip-path:var(--clip)]",
        className,
      )}
      style={{ "--clip": position === "left" ? leftClipPath : rightClipPath } as MotionStyle}
    />
  );
};

const ImageComparisonSlider = ({
  className,
  children,
  label,
}: {
  className?: string;
  children?: ReactNode;
  label: string;
}) => {
  const { motionSliderPosition, sliderPosition, setSliderPosition } =
    useContext(ImageComparisonContext)!;

  const onKeyDown = (event: KeyboardEvent) => {
    const step = KEY_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    setSliderPosition(sliderPosition + step);
  };

  const left = useTransform(motionSliderPosition, (value) => `${value}%`);

  return (
    <motion.div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(sliderPosition)}
      onKeyDown={onKeyDown}
      className={cn(
        "group absolute top-0 bottom-0 left-(--position) w-1 -translate-x-1/2 cursor-ew-resize bg-white shadow-md outline-none",
        className,
      )}
      style={{ "--position": left } as MotionStyle}
    >
      <span className="absolute top-1/2 left-1/2 size-6 -translate-1/2 border-2 border-white bg-black/50 shadow-md group-focus-visible:ring-3 group-focus-visible:ring-ring" />
      {children}
    </motion.div>
  );
};

export { ImageComparison, ImageComparisonImage, ImageComparisonSlider };
