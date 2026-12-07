import type { ImageType } from "@features/tube/formats";
import type { ChangeEvent, ComponentProps, DragEvent, RefObject } from "react";

import { Button } from "@components/ui/button";
import { Card, CardContent, CardFooter } from "@components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
  ImageComparisonImage,
  ImageComparisonSlider,
} from "@components/ui/image-comparison";
import { FORMATS } from "@features/tube/formats";
import { TubeGallery } from "@features/tube/gallery";
import { RESOLUTIONS, exportSize, type Resolution } from "@features/tube/render";
import { useTube, type TubeError } from "@features/tube/use-tube";
import { CaretDownIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { cn } from "cn";
import { useRef, useState } from "react";

function isImage(file: File | null | undefined): file is File {
  return Boolean(file?.type.startsWith("image/"));
}

export function TubeHeader({ className, ...props }: ComponentProps<"header">) {
  return <header className={cn("flex flex-col gap-2", className)} {...props} />;
}

export function TubeTitle({ className, ...props }: ComponentProps<"h1">) {
  return (
    <h1 className={cn("text-2xl font-semibold tracking-wider uppercase", className)} {...props} />
  );
}

export function TubeDescription({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("text-sm text-muted-foreground", className)} {...props} />;
}

export function TubeContent({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-6", className)} {...props} />;
}

export function TubeUpload({
  onFile,
  className,
  ...props
}: Omit<ComponentProps<"div">, "onDrop"> & { onFile: (file: File) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const accept = (file: File | null | undefined) => {
    if (isImage(file)) onFile(file);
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
      variant="dropzone"
      data-dragging={dragging}
      className={className}
      onClick={(event) => {
        if (event.target !== inputRef.current) inputRef.current?.click();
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
      {...props}
    >
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <UploadSimpleIcon />
        </EmptyMedia>
        <EmptyTitle>Upload an image</EmptyTitle>
        <EmptyDescription>Drop an image, or choose one</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline">Choose image</Button>
        <input ref={inputRef} type="file" accept="image/*" hidden onChange={onChange} />
      </EmptyContent>
    </Empty>
  );
}

export function TubeScreen({
  canvasRef,
  originalUrl,
  rendering,
  large,
  source,
  maxExport,
  saving,
  formats,
  resolution,
  onResolutionChange,
  onSave,
  onClear,
  className,
  ...props
}: ComponentProps<typeof Card> & {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  originalUrl: string | null;
  rendering: boolean;
  large: boolean;
  source?: { width: number; height: number } | null;
  maxExport?: { width: number; height: number } | null;
  saving: boolean;
  formats: readonly ImageType[];
  resolution: Resolution;
  onResolutionChange: (resolution: Resolution) => void;
  onSave: (format: ImageType) => void;
  onClear: () => void;
}) {
  return (
    <Card aria-busy={rendering} className={className} {...props}>
      <CardContent>
        <div data-slot="tube-stage" className="flex justify-center">
          <ImageComparison>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label="Post-processed version of the uploaded image"
              className="block"
            />
            {originalUrl && (
              <ImageComparisonImage src={originalUrl} alt="Original image" position="right" />
            )}
            <ImageComparisonSlider label="Share of the original image shown" />
          </ImageComparison>
        </div>
        {large && (
          <p role="status" className="mt-4 bg-warning px-3 py-2 text-warning-foreground">
            This is a large image, so it can take a while to process and save.
          </p>
        )}
        {maxExport && (
          <p className="mt-2 text-xs text-muted-foreground">
            Maximum output: {maxExport.width} × {maxExport.height} px
          </p>
        )}
      </CardContent>
      <CardFooter>
        <div className="flex w-full flex-wrap justify-end gap-2">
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
                  const tooLarge =
                    size !== null &&
                    maxExport !== null &&
                    maxExport !== undefined &&
                    (size.width > maxExport.width || size.height > maxExport.height);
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
                            {tooLarge ? " · too large" : ""}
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
              {FORMATS.map(({ type, label }) => {
                const supported = formats.includes(type);
                return (
                  <DropdownMenuItem key={type} disabled={!supported} onClick={() => onSave(type)}>
                    {supported ? label : `${label} (not supported)`}
                  </DropdownMenuItem>
                );
              })}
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

export function Tube({ className, ...props }: ComponentProps<"main">) {
  return (
    <main
      data-slot="tube"
      className={cn(
        "mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 md:px-8 md:py-12",
        className,
      )}
      {...props}
    />
  );
}

const errorMessages: Record<TubeError, string> = {
  screen: "That image couldn’t be shown. Try a PNG, JPEG or WebP file.",
  export: "The image couldn’t be saved. Try again or choose another format.",
  size: "This image is too large to save at this resolution. Choose a smaller resolution.",
  crashed: "The renderer stopped. Reload the page to try again.",
};

function TubeAlert({ error, className, ...props }: ComponentProps<"p"> & { error: TubeError }) {
  return (
    <p role="alert" className={cn("text-sm text-destructive", className)} {...props}>
      {errorMessages[error]}
    </p>
  );
}

export function TubeWorkbench() {
  const {
    canvasRef,
    loaded,
    large,
    source,
    maxExport,
    load,
    clear,
    save,
    saving,
    rendering,
    error,
    formats,
    ...output
  } = useTube();

  return (
    <>
      {loaded ? (
        <TubeScreen
          canvasRef={canvasRef}
          originalUrl={output.originalUrl}
          rendering={rendering}
          large={large}
          source={source}
          maxExport={maxExport}
          saving={saving}
          formats={formats}
          resolution={output.resolution}
          onResolutionChange={output.setResolution}
          onSave={save}
          onClear={clear}
        />
      ) : (
        <TubeUpload onFile={load} />
      )}
      {error && <TubeAlert error={error} />}
      {!loaded && <TubeGallery />}
    </>
  );
}
