import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "@phosphor-icons/react";

const Dialog = DialogPrimitive.Root;

function DialogTrigger(props: Omit<DialogPrimitive.Trigger.Props, "className">) {
  return (
    <DialogPrimitive.Trigger
      data-slot="dialog-trigger"
      className="block w-full cursor-zoom-in outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      {...props}
    />
  );
}

function DialogContent({ children, ...props }: Omit<DialogPrimitive.Popup.Props, "className">) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop className="fixed inset-0 z-40 bg-black/70" />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-4xl -translate-1/2 flex-col gap-3 overflow-y-auto bg-popover p-4 text-popover-foreground ring-1 ring-foreground/10 outline-none"
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          aria-label="Close"
          className="absolute top-3 right-3 flex size-7 cursor-pointer items-center justify-center outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <XIcon />
        </DialogPrimitive.Close>
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

function DialogTitle(props: Omit<DialogPrimitive.Title.Props, "className">) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className="pr-10 text-lg font-medium tracking-tight"
      {...props}
    />
  );
}

function DialogDescription(props: Omit<DialogPrimitive.Description.Props, "className">) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className="text-sm text-muted-foreground [&>a]:underline [&>a]:underline-offset-4"
      {...props}
    />
  );
}

export { Dialog, DialogTrigger, DialogContent, DialogTitle, DialogDescription };
