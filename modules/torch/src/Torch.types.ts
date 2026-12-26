export type TorchChangeEvent = { enabled: boolean };

/**
 * heading: degrees clockwise from magnetic north, 0..360.
 * pitch: degrees the top edge of the phone is raised above flat (negative: lowered), -90..90.
 * roll: degrees the right edge is raised above flat, -90..90.
 */
export type HeadingChangeEvent = { heading: number; pitch: number; roll: number };

export type TorchEvents = {
  onTorchChange: (event: TorchChangeEvent) => void;
  onHeadingChange: (event: HeadingChangeEvent) => void;
};
