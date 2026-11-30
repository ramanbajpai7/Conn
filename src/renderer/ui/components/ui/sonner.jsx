import { useEffect, useState } from "react"
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { Toaster as Sonner } from "sonner";
import "./toaster.css";

// The registry version reads next-themes, which is a Next.js package this app
// does not have. The theme here is whatever app.js has put on <html>, and the
// corner whatever a page in the chat's place has.
function useDocumentData(name, fallback) {
  const read = () => document.documentElement.dataset[name] || fallback
  const [value, setValue] = useState(read)

  useEffect(() => {
    const observer = new MutationObserver(() => setValue(read()))
    const attr = `data-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`
    observer.observe(document.documentElement, { attributes: true, attributeFilter: [attr] })
    return () => observer.disconnect()
  }, [])

  return value
}

const Toaster = ({
  ...props
}) => {
  const theme = useDocumentData("theme", "light")
  const corner = useDocumentData("toastCorner", "top-right")

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      closeButton
      style={
        {
          // This project's tokens are HSL triples rather than finished colours.
          "--normal-bg": "hsl(var(--popover))",
          "--normal-text": "hsl(var(--foreground))",
          "--normal-border": "hsl(var(--border))",
          "--border-radius": "10px",
          "--width": "320px",
        }
      }
      {...props}
      // Below the title bar, on the right, whatever a caller asked for. With a
      // preview open, app.js moves the right edge to clear it. A page can ask
      // for the bottom right of its own area instead, and its edge wins.
      position={corner}
      offset={{
        top: "var(--toast-top, 40px)",
        right: "var(--toast-page-right, var(--toast-right, 12px))",
        bottom: "var(--toast-bottom, 36px)",
      }}
      gap={8}
      visibleToasts={4} />
  );
}

export { Toaster }
