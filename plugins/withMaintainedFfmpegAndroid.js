const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('@expo/config-plugins');

const upstreamDependency = "implementation 'com.arthenica:ffmpeg-kit-' + safePackageName(safeExtGet('ffmpegKitPackage', 'https')) + ':' + safePackageVersion(safeExtGet('ffmpegKitPackage', 'https'))";
const maintainedDependency = "implementation 'io.github.maitrungduc1410:ffmpeg-kit-video:6.0.6'";
const iosPod = "  pod 'ffmpeg-kit-react-native', :subspecs => ['video'], :podspec => '../node_modules/ffmpeg-kit-react-native/ffmpeg-kit-react-native.podspec'\n";

module.exports = function withMaintainedFfmpegAndroid(config) {
  config = withDangerousMod(config, ['android', async (modConfig) => {
    const gradleFile = path.join(modConfig.modRequest.projectRoot, 'node_modules', 'ffmpeg-kit-react-native', 'android', 'build.gradle');
    if (!fs.existsSync(gradleFile)) {
      throw new Error('ffmpeg-kit-react-native Android build.gradle was not found');
    }
    const original = fs.readFileSync(gradleFile, 'utf8');
    if (original.includes(upstreamDependency)) {
      fs.writeFileSync(gradleFile, original.replace(upstreamDependency, maintainedDependency));
    } else if (!original.includes('io.github.maitrungduc1410:ffmpeg-kit-video:')) {
      throw new Error('Could not locate the FFmpegKit Maven dependency to update');
    }

    // The maintained `video` artifact already contains the FFmpegKit classes.
    // Exclude the upstream `min` artifact, which otherwise gets added alongside
    // it and makes Android's release duplicate-class check fail.
    const rootGradleFile = path.join(modConfig.modRequest.platformProjectRoot, 'build.gradle');
    if (!fs.existsSync(rootGradleFile)) throw new Error('Android root build.gradle was not found');
    const rootGradle = fs.readFileSync(rootGradleFile, 'utf8');
    const exclusion = "subprojects {\n    configurations.configureEach {\n        exclude group: 'io.github.maitrungduc1410', module: 'ffmpeg-kit-min'\n    }\n}\n";
    if (!rootGradle.includes("module: 'ffmpeg-kit-min'")) {
      fs.writeFileSync(rootGradleFile, `${rootGradle.trimEnd()}\n\n${exclusion}`);
    }
    return modConfig;
  }]);

  return withDangerousMod(config, ['ios', async (modConfig) => {
    const podfile = path.join(modConfig.modRequest.platformProjectRoot, 'Podfile');
    if (!fs.existsSync(podfile)) throw new Error('iOS Podfile was not found while configuring FFmpegKit');
    const original = fs.readFileSync(podfile, 'utf8');
    if (original.includes(":subspecs => ['video']") && original.includes('ffmpeg-kit-react-native')) return modConfig;
    const useNativeModules = /^([ \t]*)use_native_modules!.*$/m;
    if (!useNativeModules.test(original)) throw new Error('Could not find use_native_modules! in the iOS Podfile');
    fs.writeFileSync(podfile, original.replace(useNativeModules, `${iosPod}$&`));
    return modConfig;
  }]);
};
