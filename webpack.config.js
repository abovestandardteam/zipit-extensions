// const path = require("path");
// const HtmlWebpackPlugin = require("html-webpack-plugin");
// const { CleanWebpackPlugin } = require("clean-webpack-plugin");
// const CopyWebpackPlugin = require("copy-webpack-plugin");

// module.exports = {
//   entry: {
//     popup: "./src/popup/popup.tsx",
//     background: "./src/background.ts",
//   },
//   output: {
//     path: path.resolve(__dirname, "dist"),
//     filename: "[name].js",
//     clean: true,
//   },
//   resolve: {
//     extensions: [".ts", ".tsx", ".js", ".jsx"],
//   },
//   module: {
//     rules: [
//       {
//         test: /\.tsx?$/,
//         use: "ts-loader",
//         exclude: /node_modules/,
//       },
//       {
//         test: /\.html$/,
//         use: "html-loader",
//       },
//       {
//         test: /\.css$/,
//         use: ["style-loader", "css-loader"],
//       },
//     ],
//   },
//   plugins: [
//     new CleanWebpackPlugin(),
//     new HtmlWebpackPlugin({
//       template: "./public/popup.html",
//       filename: "popup.html",
//       chunks: ["popup"],
//     }),
//     new CopyWebpackPlugin({
//       patterns: [
//         { from: "public/manifest.json", to: "manifest.json" }, // Copy manifest.json
//         // { from: "public/icons", to: "icons" }, // Copy icons folder if exists
//       ],
//     }),
//   ],
//   devtool: "source-map",
//   mode: "development",
// };

const path = require("path");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const { CleanWebpackPlugin } = require("clean-webpack-plugin");
const CopyWebpackPlugin = require("copy-webpack-plugin");
const fs = require("fs");
const webpack = require("webpack");

module.exports = (env, argv) => {
  // Determine whether to use Chrome or Firefox manifest
  const isChrome = process.env.BROWSER === "chrome";
  const manifestPath = isChrome ? "public/manifest.chrome.json" : "public/manifest.firefox.json";

  // Check if the manifest file exists
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest file not found: ${manifestPath}`);
  }
  // ZIPIT_ENV=staging -> staging API/site + "(Staging)" name; anything else -> live.
  const zipitEnv = process.env.ZIPIT_ENV === "staging" ? "staging" : "live";
  const browserFolder = `${isChrome ? "chrome" : "firefox"}${zipitEnv === "staging" ? "-staging" : ""}`;
  return {
    entry: {
      popup: "./src/popup/popup.tsx",
      background: "./src/background.ts",
      content: "./src/lib/page_scripts/content.ts",
      "trade-banner": "./src/lib/page_scripts/trade_offers.ts",
      "trade-offer": "./src/lib/page_scripts/trade_offer.ts",
      "trade-offer-page": "./src/lib/page_scripts/trade_offer_page.ts",
      inventory: "./src/lib/page_scripts/inventory.ts",
      "inventory-page": "./src/lib/page_scripts/inventory_page.ts",
      profile: "./src/lib/page_scripts/profile.ts",
    },
    output: {
      path: path.resolve(__dirname, `dist/${browserFolder}`),
      filename: "[name].js",
      clean: true,
    },
    resolve: {
      extensions: [".ts", ".tsx", ".js", ".jsx"],
    },
    module: {
      rules: [
        {
          test: /\.tsx?$/,
          use: "ts-loader",
          exclude: /node_modules/,
        },
        {
          test: /\.html$/,
          use: "html-loader",
        },
        {
          test: /\.css$/,
          use: ["style-loader", "css-loader"],
        },
      ],
    },
    plugins: [
      new CleanWebpackPlugin(),
      new webpack.DefinePlugin({ "process.env.ZIPIT_ENV": JSON.stringify(zipitEnv) }),
      new HtmlWebpackPlugin({
        template: "./public/popup.html",
        filename: "popup.html",
        chunks: ["popup"],
      }),
      new CopyWebpackPlugin({
        patterns: [
          { from: "public/img", to: "img" },
          { from: "icons", to: "icons", context: "." },
          {
            from: manifestPath,
            to: "manifest.json",
            transform: (content) => {
              const m = JSON.parse(content.toString());
              if (zipitEnv !== "staging") {
                // Local development access is not for the stores: localhost, and Firefox's "http://*/*" that stands for it.
                const forUsers = (list) => list.filter((pattern) => !/^http:\/\/(localhost|\*)[:/]/.test(pattern));
                for (const key of ["permissions", "host_permissions"]) if (m[key]) m[key] = forUsers(m[key]);
                if (m.externally_connectable) m.externally_connectable.matches = forUsers(m.externally_connectable.matches);
                m.content_scripts = m.content_scripts
                  .map((script) => ({ ...script, matches: forUsers(script.matches) }))
                  .filter((script) => script.matches.length);
                return JSON.stringify(m, null, 2);
              }
              m.name = `${m.name} (Staging)`;
              // Fixed ID (aallckdj...) that the staging site and localhost talk to. Public key, not a secret.
              if (isChrome) m.key = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0n2TlaFR983qIsKQYzjtfKawEM4420KIw6otAFa/46W3w+tM3PBlmIoISBQCzIq8mQOEOHJMvzHjwHokhdbaOVG2ecubdyeqMXNZJgdpQBj1vM7at3hWH7r2SNBdh+93s7981SeiGg/shANFDkgz8UgMdqNnTM5Xbt8dsKOTcL1VuIsRZ+t+ET6xm9HAsh9uAWfZHTF6AlYc4xp4flz6LZAosj4S0aER8nTseUtfrClH8bgeEClsdE7IQsuOCnOTNj3X8+gvqaqZNfhHVBzXms3rzD35S+8Oz/z8QOLSjy8mzFEancfxQESVhmFq0dqQP55992gX6fEK8lDsjCJ0awIDAQAB";
              return JSON.stringify(m, null, 2);
            },
          },
          // { from: "public/icons", to: "icons" }, // Copy icons folder if exists
        ],
      }),
    ],
    devtool: "source-map",
    mode: argv.mode || "development", // Mode based on build argument
  };
};
