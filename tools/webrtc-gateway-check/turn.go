package main

import (
	"log"
	"net"
	"os"
	"os/signal"
	"syscall"

	"github.com/pion/turn/v5"
)

const realm = "teleflow.test"

func main() {
	user := os.Getenv("TELEFLOW_WEBRTC_TURN_USERNAME")
	password := os.Getenv("TELEFLOW_WEBRTC_TURN_PASSWORD")
	if user == "" || password == "" || len(os.Args) != 2 {
		log.Fatal("TURN lab address and credentials are required")
	}
	ip := net.ParseIP(os.Args[1]).To4()
	if !ip.IsPrivate() {
		log.Fatal("TURN must bind to the private gateway address")
	}
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: ip, Port: 3478})
	if err != nil {
		log.Fatal(err)
	}
	key := turn.GenerateAuthKey(user, realm, password)
	server, err := turn.NewServer(turn.ServerConfig{
		Realm: realm,
		AuthHandler: func(request *turn.RequestAttributes) (string, []byte, bool) {
			if request.Username != user || request.Realm != realm {
				return "", nil, false
			}
			return user, key, true
		},
		ListenerConfigs: []turn.ListenerConfig{{
			Listener: listener,
			RelayAddressGenerator: &turn.RelayAddressGeneratorStatic{
				Address:      ip.String(),
				RelayAddress: ip,
			},
			PermissionHandler: func(_ net.Addr, peer net.IP) bool {
				return peer.Equal(ip)
			},
		}},
	})
	if err != nil {
		log.Fatal(err)
	}
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	if err := server.Close(); err != nil {
		log.Fatal(err)
	}
}
