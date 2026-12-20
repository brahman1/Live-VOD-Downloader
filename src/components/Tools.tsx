import { Translator } from '../App';
import { BrowserLinks } from '../types';
import SiteGrabber from './SiteGrabber';
import VideoMaker from './VideoMaker';

interface ToolsProps {
  t: Translator;
  outputFolder: string;
  cutInput: { path: string; nonce: number } | null;
  /** Links found by the site grabber, shown in the link picker. */
  onGrabbedLinks: (data: BrowserLinks) => void;
}

export default function Tools({ t, cutInput, onGrabbedLinks }: ToolsProps) {
  return (
    <div className="space-y-5 max-w-4xl">
      <VideoMaker t={t} initialInput={cutInput} />
      <SiteGrabber t={t} onLinks={onGrabbedLinks} />
    </div>
  );
}
