import type { Example } from "@features/tube/examples";
import type { ComponentProps } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@components/ui/dialog";
import {
  ImageComparison,
  ImageComparisonImage,
  ImageComparisonSlider,
} from "@components/ui/image-comparison";
import { EXAMPLE_GROUPS } from "@features/tube/examples";
import { cn } from "cn";

function ExampleDialog({ example, priority }: { example: Example; priority: boolean }) {
  const { title, subject, thumbnail, result, original, credit, source, licence, shareAlike } =
    example;
  return (
    <Dialog>
      <DialogTrigger aria-label={`Compare ${title} with the original`}>
        <img
          src={thumbnail}
          alt={`${subject}, with the effect applied`}
          width={720}
          height={480}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          className="h-auto w-full"
        />
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <ImageComparison>
          <img
            src={result}
            alt={`${subject}, with the effect applied`}
            width={3240}
            height={2160}
            draggable={false}
            className="block h-auto w-full"
          />
          <ImageComparisonImage src={original} alt={`${subject}, original`} position="right" />
          <ImageComparisonSlider label="Share of the original image shown" />
        </ImageComparison>
        <DialogDescription>
          <a href={source} target="_blank" rel="noreferrer">
            {title}
          </a>
          {" by "}
          {credit},{" "}
          <a href={licence.url} target="_blank" rel="noreferrer">
            {licence.label}
          </a>
          . Cropped and resized, with the effect applied to the processed side.
          {shareAlike && ` The processed version is shared under ${licence.label}.`}
        </DialogDescription>
      </DialogContent>
    </Dialog>
  );
}

export function TubeGallery({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      aria-labelledby="examples-title"
      className={cn("flex flex-col gap-4", className)}
      {...props}
    >
      <h2 id="examples-title" className="text-lg font-medium tracking-tight">
        Examples
      </h2>
      {EXAMPLE_GROUPS.map((group, groupIndex) => (
        <div key={group.name} className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-muted-foreground">{group.name}</h3>
          <ul className="grid gap-4 md:grid-cols-3">
            {group.examples.map((example, index) => (
              <li key={example.title}>
                <ExampleDialog example={example} priority={groupIndex === 0 && index === 0} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
