import type { JSX, ReactNode } from 'react'

type IconProps = { children: ReactNode; size?: number }

export const Icon = ({ children, size = 20 }: IconProps): JSX.Element => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
)

export const PencilIcon = (): JSX.Element => (
  <Icon>
    <path d="M4 20l1-4L16 5l3 3L8 19z" />
  </Icon>
)
export const EraserIcon = (): JSX.Element => (
  <Icon>
    <path d="M9 19h11M5 15l9-9 5 5-6 6H8z" />
  </Icon>
)
export const LineIcon = (): JSX.Element => (
  <Icon>
    <path d="M5 19L19 5" />
  </Icon>
)
export const RectIcon = (): JSX.Element => (
  <Icon>
    <rect x="4" y="6" width="16" height="12" />
  </Icon>
)
export const FillIcon = (): JSX.Element => (
  <Icon>
    <path d="M5 11l7-7 7 7-7 7zM20 16c1 1.5 1 3-1 3s-2-1.5-1-3z" />
  </Icon>
)
export const PickerIcon = (): JSX.Element => (
  <Icon>
    <path d="M14 5l5 5M4 20l1-4 9-9 3 3-9 9zM15 4l5 5" />
  </Icon>
)
export const SelectIcon = (): JSX.Element => (
  <Icon>
    <rect x="4" y="4" width="16" height="16" strokeDasharray="3 3" />
  </Icon>
)
export const UndoIcon = (): JSX.Element => (
  <Icon>
    <path d="M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3" />
  </Icon>
)
export const RedoIcon = (): JSX.Element => (
  <Icon>
    <path d="M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3" />
  </Icon>
)
export const NewIcon = (): JSX.Element => (
  <Icon>
    <path d="M6 3h8l4 4v14H6zM12 11v6M9 14h6" />
  </Icon>
)
export const OpenIcon = (): JSX.Element => (
  <Icon>
    <path d="M3 7h6l2 2h10v10H3z" />
  </Icon>
)
export const SaveIcon = (): JSX.Element => (
  <Icon>
    <path d="M5 4h12l2 2v14H5zM8 4v5h7V4M8 20v-6h8v6" />
  </Icon>
)
export const ExportIcon = (): JSX.Element => (
  <Icon>
    <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
  </Icon>
)
export const EyeIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" />
  </Icon>
)
export const EyeOffIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M3 3l18 18M10 6.2A9 9 0 0 1 12 6c6 0 10 6 10 6a16 16 0 0 1-3 3.5M6 8C3.5 9.8 2 12 2 12s4 7 10 7c1.4 0 2.7-.3 3.8-.8" />
  </Icon>
)
export const UpIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M6 15l6-6 6 6" />
  </Icon>
)
export const DownIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M6 9l6 6 6-6" />
  </Icon>
)
export const PlusIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
)
export const TrashIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
  </Icon>
)
export const PlayIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M7 5l12 7-12 7z" />
  </Icon>
)
export const PauseIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M8 5v14M16 5v14" />
  </Icon>
)
export const OnionIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M9 6a6 6 0 100 12M15 6a6 6 0 110 12M9 6h6M9 18h6" />
  </Icon>
)
export const DuplicateIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M9 9h10v10H9zM5 15V5h10" />
  </Icon>
)
export const FrameLeftIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M10 6l-6 6 6 6M4 12h16" />
  </Icon>
)
export const FrameRightIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M14 6l6 6-6 6M20 12H4" />
  </Icon>
)
export const PreviewsIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M3 6h18v12H3zM9 6v12M15 6v12" />
  </Icon>
)
export const LayersIcon = (): JSX.Element => (
  <Icon>
    <path d="M12 4l9 5-9 5-9-5zM3 14l9 5 9-5" />
  </Icon>
)
export const MinusIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M5 12h14" />
  </Icon>
)
export const ZoomFitIcon = (): JSX.Element => (
  <Icon size={18}>
    <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
  </Icon>
)
