package main

import (
	"embed"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	appService := NewApp()

	app := application.New(application.Options{
		Name: "TeleFlow",
		Services: []application.Service{
			application.NewService(appService),
			application.NewService(appService.engineBinding),
			application.NewService(appService.scenarioBinding),
			application.NewService(appService.mediaBinding),
			application.NewService(appService.settingsBinding),
			application.NewService(appService.updateBinding),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
	})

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
