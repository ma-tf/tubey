import type { ComponentProps } from "react";

type DivProps = Omit<ComponentProps<"div">, "className">;

function Card(props: DivProps) {
  return (
    <div
      data-slot="card"
      className="group/card flex flex-col gap-(--card-spacing) overflow-hidden bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0"
      {...props}
    />
  );
}

function CardContent(props: DivProps) {
  return <div data-slot="card-content" className="px-(--card-spacing)" {...props} />;
}

function CardFooter(props: DivProps) {
  return (
    <div
      data-slot="card-footer"
      className="flex items-center border-t bg-muted/50 p-(--card-spacing)"
      {...props}
    />
  );
}

export { Card, CardFooter, CardContent };
