package binding

import "teleflow/internal/settings"

type PBXInstanceDTO struct {
	ID               string `json:"id"`
	Name             string `json:"name"`
	Host             string `json:"host"`
	Port             string `json:"port"`
	Transport        string `json:"transport"`
	RegisterInterval string `json:"registerInterval"`
}

func newPBXInstanceDTO(source settings.PBXInstance) PBXInstanceDTO {
	return PBXInstanceDTO{
		ID:               source.ID,
		Name:             source.Name,
		Host:             source.Host,
		Port:             source.Port,
		Transport:        source.Transport,
		RegisterInterval: source.RegisterInterval,
	}
}

func newPBXInstanceDTOs(source []settings.PBXInstance) []PBXInstanceDTO {
	items := make([]PBXInstanceDTO, 0, len(source))
	for _, instance := range source {
		items = append(items, newPBXInstanceDTO(instance))
	}
	return items
}

func (dto PBXInstanceDTO) toPBXInstance() settings.PBXInstance {
	return settings.PBXInstance{
		ID:               dto.ID,
		Name:             dto.Name,
		Host:             dto.Host,
		Port:             dto.Port,
		Transport:        dto.Transport,
		RegisterInterval: dto.RegisterInterval,
	}
}
