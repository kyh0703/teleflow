package main

import (
	"embed"
	"log"
	"os"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"

	"teleflow/internal/adapters/wails/appupdate"
	"teleflow/internal/config"
	"teleflow/internal/version"
)

func serverOriginPatterns(raw string) []string {
	var patterns []string
	for _, item := range strings.Split(raw, ",") {
		if item = strings.TrimSpace(item); item != "" {
			patterns = append(patterns, item)
		}
	}
	return patterns
}

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	if err := config.InitializeWorkspace(); err != nil {
		log.Fatal("Cannot open the selected TeleFlow workspace: ", err)
	}
	appService := NewApp()

	app := application.New(application.Options{
		Name: "TeleFlow",
		Services: []application.Service{
			application.NewService(appService),
			application.NewService(appService.engineBinding),
			application.NewService(appService.scenarioBinding),
			application.NewService(appService.mediaBinding),
			application.NewService(appService.updateBinding),
			application.NewService(appService.logBinding),
			application.NewService(appService.captureBinding),
		},
		Assets: application.AssetOptions{
			Handler: appService.recordings.Assets(application.AssetFileServerFS(assets)),
		},
		Server: application.ServerOptions{
			WebSocketOriginPatterns: serverOriginPatterns(os.Getenv("TELEFLOW_PREVIEW_ORIGINS")),
		},
	})

	if err := appupdate.Configure(app.Updater, version.Version); err != nil {
		log.Fatal("Cannot initialize the application updater: ", err)
	}

	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "TeleFlow",
		Width:            1440,
		Height:           900,
		BackgroundColour: application.NewRGB(27, 38, 54),
		URL:              "/",
	})

	if err := app.Run(); err != nil {
		println("Error:", err.Error())
	}
}
