package scenario

import sqlite "teleflow/internal/adapters/sqlite/scenario"

type Repository = sqlite.Repository

var NewRepository = sqlite.NewRepository
