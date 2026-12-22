const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "..");

const config = getDefaultConfig(projectRoot);
const defaultResolveRequest = config.resolver.resolveRequest;

if (!config.resolver.assetExts.includes("wasm")) {
  config.resolver.assetExts.push("wasm");
}

config.watchFolders = Array.from(new Set([...(config.watchFolders || []), workspaceRoot]));
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Dependency junctions must not redirect TESTDYNAMIC workflow code to production sources.
  const localPackage = ["event-core", "shared-context", "shared-domain", "shared-workflow"]
    .find(name => moduleName === `@dynamic/${name}`);
  if (localPackage) return { type: "sourceFile", filePath: path.resolve(workspaceRoot, `packages/${localPackage}/src/index.ts`) };
  if (platform === "web" && moduleName === "expo-sqlite") {
    return {
      type: "sourceFile",
      filePath: path.resolve(projectRoot, "src/shims/expo-sqlite.web.js"),
    };
  }

  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }

  return context.resolveRequest(context, moduleName, platform);
};
config.resolver.extraNodeModules = {
  "@dynamic/event-core": path.resolve(workspaceRoot, "packages/event-core"),
  "@dynamic/shared-context": path.resolve(workspaceRoot, "packages/shared-context"),
  "@dynamic/shared-domain": path.resolve(workspaceRoot, "packages/shared-domain"),
  "@dynamic/shared-workflow": path.resolve(workspaceRoot, "packages/shared-workflow"),
};

const defaultEnhanceMiddleware = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const enhanced = defaultEnhanceMiddleware(middleware, server);

  return (req, res, next) => {
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    enhanced(req, res, next);
  };
};

module.exports = config;
