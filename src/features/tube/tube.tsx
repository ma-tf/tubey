import type { ImageType } from "@features/tube/formats";
import type { ExportSize } from "@features/tube/limits";
import type { SourceKind } from "@features/tube/source";
import type { Size } from "@features/tube/surface";
import type { VideoChoice } from "@features/tube/video-export";
import type { ChangeEvent, DragEvent, RefObject } from "react";

import { Button } from "@components/ui/button";
import { Card, CardContent, CardFooter } from "@components/ui/card";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@components/ui/empty";
import {
  ImageComparison,
  ImageComparisonCanvas,
  ImageComparisonImage,
  ImageComparisonSlider,
} from "@components/ui/image-comparison";
import { FORMATS } from "@features/tube/formats";
import { TubeGallery } from "@features/tube/gallery";
import { fits } from "@features/tube/limits";
import { RESOLUTIONS, exportSize, type Resolution } from "@features/tube/render";
import { sourceKind } from "@features/tube/source";
import { ALL_STAGES, STAGES, type StageId, type Stages } from "@features/tube/stages";
import { useTube, type ExportProgress, type TubeError } from "@features/tube/use-tube";
import { choiceFor, lacksEncoder, maxVideoExport } from "@features/tube/video-export";
import { CaretDownIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { useRef, useState } from "react";

export function TubeUpload({
  onFile,
  onIntent,
}: {
  onFile: (file: File) => void;
  onIntent?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const accept = (file: File | null | undefined) => {
    if (file && sourceKind(file)) onFile(file);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    accept(event.dataTransfer.files[0]);
  };

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    accept(event.target.files?.[0]);
    event.target.value = "";
  };

  return (
    <Empty
      data-dragging={dragging}
      onPointerEnter={onIntent}
      onFocus={onIntent}
      onClick={(event) => {
        if (event.target === inputRef.current) return;
        onIntent?.();
        inputRef.current?.click();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragging(false);
      }}
      onDrop={onDrop}
    >
      <EmptyHeader>
        <EmptyMedia>
          <UploadSimpleIcon />
        </EmptyMedia>
        <EmptyTitle>Upload an image or video</EmptyTitle>
        <EmptyDescription>Drop an image or video, or choose one</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline">Choose file</Button>
        <input ref={inputRef} type="file" accept="image/*,video/*" hidden onChange={onChange} />
      </EmptyContent>
    </Empty>
  );
}

const SCRUB_STEP = 0.05;
const ROW_CLASS = "mt-3 flex items-center gap-3 text-xs text-muted-foreground tabular-nums";

function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function remainingLabel(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (seconds < 60) return "less than a minute left";
  if (minutes < 60) return `about ${minutes} min left`;
  const rest = minutes % 60;
  return `about ${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""} left`;
}

function ExportBar({
  progress,
  remaining,
  onCancel,
}: ExportProgress & { onCancel?: (() => void) | undefined }) {
  const percent = Math.floor(progress * 100);
  const left = remaining === null ? null : remainingLabel(remaining);
  return (
    <>
      <div data-slot="tube-export" className={ROW_CLASS}>
        <progress
          className="h-2 min-w-0 flex-1 accent-primary"
          max={1}
          value={progress}
          aria-label="Video export progress"
          aria-valuetext={left ? `${percent}%, ${left}` : `${percent}%`}
        />
        <span>{left ? `${percent}% · ${left}` : `${percent}%`}</span>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p role="status" className="sr-only">
        Exporting video, {Math.floor(percent / 10) * 10}%
      </p>
    </>
  );
}

export function TubeScreen({
  canvasRef,
  untreatedRef,
  originalUrl,
  rendering,
  large,
  source,
  position,
  maxExport,
  videoChoices,
  saving,
  exporting,
  formats,
  resolution,
  videoResolution = resolution,
  stages = ALL_STAGES,
  onStageChange,
  onResolutionChange,
  onSeek,
  onSave,
  onSaveVideo,
  onCancel,
  onClear,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  untreatedRef: RefObject<HTMLCanvasElement | null>;
  originalUrl: string | null;
  rendering: boolean;
  large: boolean;
  source: (Size & { kind?: SourceKind }) | null;
  position: { time: number; duration: number } | null;
  maxExport: ExportSize | null;
  videoChoices?: readonly VideoChoice[] | null | undefined;
  saving: boolean;
  exporting?: ExportProgress | null | undefined;
  formats: readonly ImageType[];
  resolution: Resolution;
  videoResolution?: Resolution | undefined;
  stages?: Stages | undefined;
  onStageChange?: ((id: StageId, on: boolean) => void) | undefined;
  onResolutionChange: (resolution: Resolution) => void;
  onSeek: (time: number) => void;
  onSave: (format: ImageType) => void;
  onSaveVideo?: (() => void) | undefined;
  onCancel?: (() => void) | undefined;
  onClear: () => void;
}) {
  const video = source?.kind === "video";
  const videoChoice = choiceFor(videoChoices, videoResolution);
  const encoder = videoChoice?.encoder ?? "accepted";
  const noVideoEncoder = lacksEncoder(videoChoices);
  const shownMaxExport = videoChoices ? maxVideoExport(videoChoices) : maxExport;
  const videoLabel = noVideoEncoder
    ? "Save video (not supported)"
    : encoder === "rejected"
      ? "Save video (too large)"
      : videoChoice && videoResolution.id !== resolution.id
        ? `Save video (${videoChoice.size.width} × ${videoChoice.size.height})`
        : "Save video";
  const awaited = video && rendering;
  const pictureItems = FORMATS.map(({ type, label }) => {
    const supported = formats.includes(type);
    return (
      <DropdownMenuItem key={type} disabled={!supported || awaited} onClick={() => onSave(type)}>
        {supported ? label : `${label} (not supported)`}
      </DropdownMenuItem>
    );
  });

  return (
    <Card aria-busy={rendering}>
      <CardContent>
        <div data-slot="tube-stage" className="flex justify-center">
          <ImageComparison>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={
                video
                  ? "Post-processed frame of the uploaded video"
                  : "Post-processed version of the uploaded image"
              }
              className="block"
            />
            {video && <ImageComparisonCanvas ref={untreatedRef} label="Untreated frame" />}
            {video && <ImageComparisonSlider label="Share of the untreated frame shown" />}
            {originalUrl && <ImageComparisonImage src={originalUrl} alt="Original image" />}
            {originalUrl && <ImageComparisonSlider label="Share of the original image shown" />}
          </ImageComparison>
        </div>
        {position && (
          <div data-slot="tube-scrubber" className={ROW_CLASS}>
            <input
              type="range"
              className="min-w-0 flex-1 accent-primary"
              min={0}
              max={position.duration}
              step={SCRUB_STEP}
              value={position.time}
              disabled={saving}
              aria-label="Position in the video"
              aria-valuetext={`${clock(position.time)} of ${clock(position.duration)}`}
              onChange={(event) => onSeek(Number(event.target.value))}
            />
            <span>
              {clock(position.time)} / {clock(position.duration)}
            </span>
          </div>
        )}
        {exporting && <ExportBar {...exporting} onCancel={onCancel} />}
        {large && (
          <p role="status" className="mt-4 bg-warning px-3 py-2 text-warning-foreground">
            This is a large {video ? "video" : "image"}, so it can take a while to process and save.
          </p>
        )}
        {noVideoEncoder && (
          <p className="mt-2 text-xs text-muted-foreground">
            This browser can’t save videos. Frames can still be saved as images.
          </p>
        )}
        {shownMaxExport && !noVideoEncoder && (
          <p className="mt-2 text-xs text-muted-foreground">
            Maximum {videoChoices ? "video output" : "output"}: {shownMaxExport.width} ×{" "}
            {shownMaxExport.height} px
          </p>
        )}
      </CardContent>
      <CardFooter>
        <div className="flex w-full flex-wrap justify-end gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" disabled={saving} />}>
              Effect
              <CaretDownIcon data-icon="inline-end" />
            </DropdownMenuTrigger>
            <DropdownMenuContent aria-label="Parts of the effect">
              {STAGES.map(({ id, label }) => (
                <DropdownMenuCheckboxItem
                  key={id}
                  checked={stages[id]}
                  onCheckedChange={(on) => onStageChange?.(id, on)}
                >
                  {label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" disabled={saving} />}>
              {resolution.label}
              <CaretDownIcon data-icon="inline-end" />
            </DropdownMenuTrigger>
            <DropdownMenuContent aria-label="Output resolution">
              <DropdownMenuRadioGroup value={resolution.id}>
                {RESOLUTIONS.map((option) => {
                  const size = source
                    ? exportSize(source.width, source.height, option.scale)
                    : null;
                  const tooLarge = size !== null && maxExport !== null && !fits(size, maxExport);
                  const choice = noVideoEncoder ? undefined : choiceFor(videoChoices, option);
                  const differs =
                    choice &&
                    (choice.size.width !== size?.width || choice.size.height !== size.height);
                  const note = tooLarge
                    ? " · too large"
                    : choice?.encoder === "rejected"
                      ? " · too large for video"
                      : differs
                        ? ` · video ${choice.size.width} × ${choice.size.height}`
                        : "";
                  return (
                    <DropdownMenuRadioItem
                      key={option.id}
                      value={option.id}
                      disabled={tooLarge}
                      onClick={() => onResolutionChange(option)}
                    >
                      <span className="flex flex-col">
                        <span>{option.label}</span>
                        {size && (
                          <span className="text-xs text-muted-foreground">
                            {size.width} × {size.height}
                            {note}
                          </span>
                        )}
                      </span>
                    </DropdownMenuRadioItem>
                  );
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" disabled={saving} />}>
              {saving ? "Saving…" : "Save as"}
              <CaretDownIcon data-icon="inline-end" />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {video ? (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Save frame</DropdownMenuLabel>
                  {pictureItems}
                </DropdownMenuGroup>
              ) : (
                pictureItems
              )}
              {onSaveVideo && (
                <DropdownMenuItem
                  disabled={encoder !== "accepted" || noVideoEncoder}
                  onClick={onSaveVideo}
                >
                  {videoLabel}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" onClick={onClear}>
            Clear
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}

const errorMessages: Record<TubeError, string> = {
  screen: "That file couldn’t be shown. Try another image or video.",
  picture: "The image couldn’t be saved. Try again or choose another format.",
  video: "The video couldn’t be exported. Try again.",
  "still-size": "This image is too large to save at this resolution. Choose a smaller resolution.",
  "frame-size": "This frame is too large to save at this resolution. Choose a smaller resolution.",
  "video-size": "This video is too large to save at this resolution. Choose a smaller resolution.",
  unsupported: "This browser can’t open videos. Images still work.",
  undecodable: "This browser can’t decode that video’s codec. Try an MP4 with H.264 video.",
  crashed: "The renderer stopped. Reload the page to try again.",
};

export function TubeWorkbench() {
  const { onFile, warm, error, silent, ...screen } = useTube();

  return (
    <>
      {screen.source ? <TubeScreen {...screen} /> : <TubeUpload onFile={onFile} onIntent={warm} />}
      {silent && (
        <p data-slot="tube-notice" role="status" className="text-sm text-muted-foreground">
          The video was saved without sound. This browser can’t copy or encode its audio.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessages[error]}
        </p>
      )}
      {!screen.source && <TubeGallery />}
    </>
  );
}
