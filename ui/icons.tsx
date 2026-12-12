import { useState } from "react";
import {
  Activity,
  AlarmClock,
  Aperture,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  AudioLines,
  BatteryCharging,
  Bell,
  BookOpen,
  Bookmark,
  Briefcase,
  Calculator,
  Calendar,
  Camera,
  Check,
  Circle,
  CircleDot,
  Clipboard,
  ClipboardList,
  Clock,
  Cloud,
  Code,
  Coffee,
  Command,
  Copy,
  Crop,
  Disc,
  Download,
  Eye,
  Files,
  Film,
  Flame,
  Folder,
  Gamepad2,
  Gauge,
  Globe,
  Grid2X2,
  Headphones,
  Heart,
  House,
  Image as Picture,
  Keyboard,
  Laptop,
  Layers,
  Lightbulb,
  Link,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Mic,
  MicOff,
  Monitor,
  Moon,
  Mouse,
  Music,
  NotebookPen,
  PanelsTopLeft,
  Pause,
  Phone,
  Piano,
  Play,
  Plus,
  Power,
  Radio,
  Redo2,
  RefreshCw,
  Repeat,
  Rocket,
  Save,
  ScanLine,
  Scissors,
  Search,
  Send,
  Settings,
  Share,
  Shield,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Speaker,
  Square,
  Star,
  Sun,
  Terminal,
  Timer,
  Trash2,
  Tv,
  Undo2,
  Upload,
  User,
  Video,
  VideoOff,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { Face } from "./model";
const icons: Record<string, LucideIcon> = {
  ScanLine,
  Folder,
  Search,
  NotebookPen,
  Moon,
  SkipBack,
  Play,
  SkipForward,
  VolumeX,
  Headphones,
  Copy,
  Clipboard,
  Undo2,
  Globe,
  House,
  Music,
  Piano,
  Mic,
  MicOff,
  Volume1,
  Volume2,
  Video,
  VideoOff,
  Pause,
  Square,
  Radio,
  Disc,
  AudioLines,
  SlidersHorizontal,
  Speaker,
  Shuffle,
  Repeat,
  Film,
  Tv,
  Camera,
  Aperture,
  Crop,
  Picture,
  Eye,
  Gamepad2,
  Monitor,
  Laptop,
  Keyboard,
  Mouse,
  Command,
  PanelsTopLeft,
  Grid2X2,
  Files,
  Download,
  Upload,
  Save,
  Scissors,
  Redo2,
  ClipboardList,
  Trash2,
  RefreshCw,
  Link,
  Terminal,
  Code,
  Calculator,
  Briefcase,
  Calendar,
  Mail,
  Send,
  Share,
  Phone,
  MessageCircle,
  User,
  MapPin,
  BookOpen,
  Bookmark,
  Timer,
  Clock,
  AlarmClock,
  Bell,
  Settings,
  Wifi,
  BatteryCharging,
  Power,
  Lock,
  Shield,
  Cloud,
  Activity,
  Gauge,
  Layers,
  Lightbulb,
  Sun,
  Star,
  Heart,
  Flame,
  Zap,
  Sparkles,
  Coffee,
  Rocket,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Circle,
  CircleDot,
  Check,
  Plus,
  X,
};
export const names = (s: string) => s.replace(/([a-z])([A-Z0-9])/g, "$1 $2");
export function Glyph({ name, size = 20 }: { name: string; size?: number }) {
  const Icon = Object.hasOwn(icons, name) ? icons[name] : Grid2X2;
  return name === "None" ? null : (
    <Icon
      size={size}
      strokeWidth={1.85}
      fill={
        ["Play", "SkipForward", "SkipBack", "Square", "Pause"].includes(name)
          ? "currentColor"
          : "none"
      }
    />
  );
}
export function IconPicker({
  face,
  choose,
}: {
  face: Face;
  choose: (s: string) => void;
}) {
  const [q, set] = useState("");
  const matches = Object.keys(icons).filter((n) =>
    names(n)
      .toLowerCase()
      .replaceAll(" ", "")
      .includes(q.toLowerCase().replaceAll(" ", "")),
  );
  return (
    <>
      <input
        autoFocus
        placeholder="Find an icon…"
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      <div className="icons">
        {matches.map((name) => (
          <button
            key={name}
            title={names(name)}
            aria-label={names(name)}
            className={face.icon === name ? "chosen" : ""}
            onClick={() => choose(name)}
          >
            <Glyph name={name} size={24} />
          </button>
        ))}
      </div>
      {!matches.length && <p>No matching icons</p>}
      <button className="soft" onClick={() => choose("None")}>
        No icon
      </button>
    </>
  );
}
