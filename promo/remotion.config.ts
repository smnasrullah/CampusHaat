import { Config } from '@remotion/cli/config';

// Compositions are laid out at 1920x1080 (or 1080x1920); the render script passes --scale=2 for the 3840x2160 master.
Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(96);
Config.setOverwriteOutput(true);
Config.setConcurrency(4);
