const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('@expo/config-plugins');

const upstreamDependency = "implementation 'com.arthenica:ffmpeg-kit-' + safePackageName(safeExtGet('ffmpegKitPackage', 'https')) + ':' + safePackageVersion(safeExtGet('ffmpegKitPackage', 'https'))";
const maintainedDependency = "implementation 'io.github.maitrungduc1410:ffmpeg-kit-min:6.0.6'";

module.exports = function withMaintainedFfmpegAndroid(config) {
  return withDangerousMod(config, ['android', async (modConfig) => {
    const gradleFile = path.join(modConfig.modRequest.projectRoot, 'node_modules', 'ffmpeg-kit-react-native', 'android', 'build.gradle');
    if (!fs.existsSync(gradleFile)) {
      throw new Error('ffmpeg-kit-react-native Android build.gradle was not found');
    }
    const original = fs.readFileSync(gradleFile, 'utf8');
    if (original.includes(upstreamDependency)) {
      fs.writeFileSync(gradleFile, original.replace(upstreamDependency, maintainedDependency));
    } else if (!original.includes('dev.ffmpegkit-maintained:ffmpeg-kit-')) {
      throw new Error('Could not locate the FFmpegKit Maven dependency to update');
    }
    return modConfig;
  }]);
};
