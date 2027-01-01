import type { ComponentProps } from "react";

type DivProps = Omit<ComponentProps<"div">, "className">;

function Empty(props: DivProps) {
  return (
    <div
      data-slot="empty"
      data-variant="dropzone"
      className="flex w-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-4 border border-dashed p-12 text-center text-balance transition-colors hover:bg-muted/50 data-[dragging=true]:border-primary data-[dragging=true]:bg-muted"
      {...props}
    />
  );
}

function EmptyHeader(props: DivProps) {
  return (
    <div
      data-slot="empty-header"
      className="flex max-w-sm flex-col items-center gap-2"
      {...props}
    />
  );
}

function EmptyMedia(props: DivProps) {
  return (
    <div
      data-slot="empty-icon"
      data-variant="icon"
      className="mb-2 flex size-10 shrink-0 items-center justify-center bg-muted text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-6"
      {...props}
    />
  );
}

function EmptyTitle(props: DivProps) {
  return (
    <div
      data-slot="empty-title"
      className="font-heading text-lg font-medium tracking-tight"
      {...props}
    />
  );
}

function EmptyDescription(props: Omit<ComponentProps<"p">, "className">) {
  return (
    <div
      data-slot="empty-description"
      className="text-sm/relaxed text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary"
      {...props}
    />
  );
}

function EmptyContent(props: DivProps) {
  return (
    <div
      data-slot="empty-content"
      className="flex w-full max-w-sm min-w-0 flex-col items-center gap-4 text-sm text-balance"
      {...props}
    />
  );
}

export { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyContent, EmptyMedia };
