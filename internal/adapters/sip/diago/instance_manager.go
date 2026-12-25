package diago

import (
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

var listenPacket = net.ListenPacket
var listenStream = net.Listen
var unregisterCleanupTimeout = 5 * time.Second
var unregisterCleanupWorkers = 16

var sipWireParser = func() *sip.Parser {
	headers := maps.Clone(sip.DefaultHeadersParser())
	delete(headers, "refer-to")
	return sip.NewParser(sip.WithHeadersParsers(headers))
}()

type registerTransaction interface {
	Register(ctx context.Context) error
	Qualify(ctx context.Context) error
	QualifyLoop(ctx context.Context) error
	Unregister(ctx context.Context) error
	Close() error
}

var newRegisterTransaction = func(ctx context.Context, inst *ManagedInstance, recipient sip.Uri, opts diago.RegisterOptions) (registerTransaction, error) {
	return newManagedRegisterTransaction(ctx, inst, recipient, opts)
}

func shouldBindLoopback(config SipInstanceConfig) bool {
	host := strings.TrimSpace(config.PBXHost)
	if host == "" {
		return true
	}

	normalizedHost := strings.ToLower(host)
	if normalizedHost == "localhost" {
		return true
	}

	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func resolveBindHost(config SipInstanceConfig) string {
	if config.UseCustomLocalEndpoint && strings.TrimSpace(config.LocalIP) != "" {
		return strings.TrimSpace(config.LocalIP)
	}
	if config.NATBindIP != "" {
		return config.NATBindIP
	}

	if shouldBindLoopback(config) {
		return "127.0.0.1"
	}

	return "0.0.0.0"
}

func resolveExternalHost(ctx context.Context, config SipInstanceConfig, bindHost string) string {
	if config.UseCustomLocalEndpoint && strings.TrimSpace(config.LocalIP) != "" {
		return strings.TrimSpace(config.LocalIP)
	}
	if config.NATBindIP != "" {
		return config.NATBindIP
	}

	if shouldBindLoopback(config) {
		return "127.0.0.1"
	}

	if config.HasRedundantRegistration() {
		for _, endpoint := range [2]struct{ host, port string }{
			{config.PBXHost, config.PBXPort}, {config.SecondaryHost, strconv.Itoa(config.SecondaryPort)},
		} {
			lookup, cancel := context.WithTimeout(ctx, registrarProbeTimeout)
			host := resolveOutboundHost(lookup, endpoint.host, endpoint.port)
			cancel()
			if host != "" {
				return host
			}
		}
	} else if host := resolveOutboundHost(ctx, config.PBXHost, sipTargetPort(strings.TrimSpace(config.PBXPort), normalizeTransport(config.PBXTransport))); host != "" {
		return host
	}

	ip, _, err := sip.ResolveInterfacesIP("ip4", nil)
	if err == nil && ip != nil && !ip.IsUnspecified() {
		return ip.String()
	}

	if strings.TrimSpace(bindHost) != "" {
		return bindHost
	}

	return "127.0.0.1"
}

func sipProfileSocket(config SipInstanceConfig) bool {
	return config.NATBindIP != "" || config.NATSIPIP != ""
}

func advertisedSIPEndpoint(config SipInstanceConfig, localHost string, localPort int) (string, int) {
	if config.NATSIPIP == "" {
		return localHost, localPort
	}
	if config.NATSIPPort != 0 {
		return config.NATSIPIP, config.NATSIPPort
	}
	return config.NATSIPIP, localPort
}

func resolveMediaExternalIP(config SipInstanceConfig, localHost string) (net.IP, error) {
	if config.NATMediaIP != "" {
		return net.ParseIP(config.NATMediaIP), nil
	}
	if config.NATSIPIP == "" {
		return nil, nil
	}
	ip := net.ParseIP(localHost)
	if ip != nil && !ip.IsUnspecified() {
		return ip, nil
	}
	network := "ip4"
	if ip != nil && ip.To4() == nil {
		network = "ip6"
	}
	ip, _, err := sip.ResolveInterfacesIP(network, nil)
	return ip, err
}

func resolveOutboundHost(ctx context.Context, host, port string) string {
	targetHost := strings.TrimSpace(host)
	if targetHost == "" {
		return ""
	}

	targetPort := strings.TrimSpace(port)
	if targetPort == "" {
		targetPort = "5060"
	}

	var dialer net.Dialer
	conn, err := dialer.DialContext(ctx, "udp", net.JoinHostPort(targetHost, targetPort))
	if err != nil {
		return ""
	}
	defer conn.Close()

	addr, ok := conn.LocalAddr().(*net.UDPAddr)
	if !ok || addr.IP == nil || addr.IP.IsUnspecified() {
		return ""
	}

	return addr.IP.String()
}

// ManagedInstance는 관리되는 diago SIP UA 인스턴스
type ManagedInstance struct {
	traffic        *poolTraffic
	Config         SipInstanceConfig
	UA             *diago.Diago
	SIPUA          *sipgo.UserAgent
	Port           int
	udpListenAddr  string
	incomingCh     chan incomingCall
	receiverDone   chan struct{}
	loopback       *loopbackSIPListener
	registrar      *wsRegistrar
	serveCtx       context.Context
	cancel         context.CancelFunc
	registerTx     registerTransaction
	registerTxs    []registerTransactionEntry
	registerSlot   *time.Timer
	registrars     *registrarPair
	stopMonitor    func()
	sharedSIPHost  string
	wan            *wanAdvertisement
	traceFn        sipTraceHandler
	sipInfo        sipInfoDialogs
	peerBYEs       sync.Map
	ringGroupSends *ringGroupSends
	prackSends     *sipSendTrace
	sessionSends   *sipSendTrace
	remoteAnswer   remoteAnswerWaiters
	referCalls     sync.Map
	incomingRefer  atomic.Pointer[incomingReferWaiter]

	sessionTimerSchedule func(time.Duration, func()) func()
}

type incomingCall struct {
	dialog     *diago.DialogServerSession
	receivedAt time.Time
}

type registerTransactionEntry struct {
	dn string
	tx registerTransaction
}

type sipTraceWire struct {
	socket    sip.SocketInfo
	raw       string
	rewritten bool
}

type sipTraceHandler func(observed time.Time, instanceID, direction string, msg sip.Message, wire sipTraceWire)
type cleanupErrorHandler func(instanceID, message string)
type loggerFactory func(ctx context.Context, instanceID string) *slog.Logger

type localEndpointKey struct {
	transport string
	bindHost  string
	port      int
}

type sipTraceRouter struct{}

var activeSIPTraceManagers sync.Map

func init() {
	sip.SIPDebugTracer(sipTraceRouter{})
	sip.SIPDebug = true
}

func (sipTraceRouter) SIPTraceRead(transport, local, remote string, packet []byte) {
	observed := time.Now()
	if isSIPStreamTransport(transport) {
		return
	}
	activeSIPTraceManagers.Range(func(key, _ any) bool {
		key.(*InstanceManager).handleSIPTrace(observed, "received", sip.SocketInfo{Transport: transport, LocalAddr: local, RemoteAddr: remote}, packet)
		return true
	})
}

func (sipTraceRouter) SIPTraceWrite(transport, local, remote string, packet []byte) {
	observed := time.Now()
	activeSIPTraceManagers.Range(func(key, _ any) bool {
		key.(*InstanceManager).traceWrite(observed, sip.SocketInfo{Transport: transport, LocalAddr: local, RemoteAddr: remote}, packet)
		return true
	})
}

// InstanceManager는 diago SIP UA 인스턴스를 생성하고 관리한다
type InstanceManager struct {
	mu             sync.Mutex
	instances      map[string]*ManagedInstance
	dnToID         map[string]string
	basePort       int
	nextPort       int
	maxRetries     int
	ctx            context.Context
	traceFn        sipTraceHandler
	tcpTraceOwners map[sip.SocketInfo]string
	cleanupErrorFn cleanupErrorHandler
	registrarEvent func(map[string]any)
	monitorEvent   func(map[string]any)
	packetObserver media.PacketObserver
	loggerFn       loggerFactory
	inviteWrites   sync.Map
	ringGroupSends *ringGroupSends
	prackSends     *sipSendTrace
	sessionSends   *sipSendTrace

	streamTraceSends sync.Map
}

func (im *InstanceManager) SetPacketObserver(observer media.PacketObserver) {
	im.packetObserver = observer
}

func NewInstanceManager() *InstanceManager {
	return &InstanceManager{
		instances:  make(map[string]*ManagedInstance),
		dnToID:     make(map[string]string),
		basePort:   15060,
		nextPort:   15060,
		maxRetries: 10,
	}
}

func (im *InstanceManager) SetContext(ctx context.Context) {
	im.mu.Lock()
	defer im.mu.Unlock()
	im.ctx = ctx
}

func (im *InstanceManager) SetSIPTraceHandler(fn sipTraceHandler) {
	im.mu.Lock()
	defer im.mu.Unlock()
	im.traceFn = fn
}

func (im *InstanceManager) SetCleanupErrorHandler(fn cleanupErrorHandler) {
	im.mu.Lock()
	defer im.mu.Unlock()
	im.cleanupErrorFn = fn
}

func (im *InstanceManager) SetLoggerFactory(fn loggerFactory) {
	im.mu.Lock()
	defer im.mu.Unlock()
	im.loggerFn = fn
}

// stringToCodecs는 코덱 이름 문자열 배열을 media.Codec 배열로 변환한다
func stringToCodecs(codecNames []string) []media.Codec {
	codecs := make([]media.Codec, 0, len(codecNames)+1)
	for _, name := range codecNames {
		switch name {
		case "PCMU":
			codecs = append(codecs, media.CodecAudioUlaw)
		case "PCMA":
			codecs = append(codecs, media.CodecAudioAlaw)
		}
	}
	// telephone-event는 항상 마지막에 추가 (DTMF 지원)
	codecs = append(codecs, media.CodecTelephoneEvent8000)
	return codecs
}

// CreateInstances는 ExecutionGraph의 모든 인스턴스에 대해 diago UA를 생성한다
func (im *InstanceManager) CreateInstances(graph *ExecutionGraph) (createErr error) {
	im.mu.Lock()
	defer im.mu.Unlock()

	ctx := im.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	loopbackEndpoints, err := graph.LoopbackEndpoints()
	if err != nil {
		return err
	}

	for instanceID, chain := range graph.Instances {
		if err := chain.Config.NormalizeRegistration(); err != nil {
			return fmt.Errorf("invalid registration for instance %s: %w", instanceID, err)
		}
		if chain.Pool != nil && chain.Config.HasRedundantRegistration() {
			return fmt.Errorf("redundant registration not supported for pool %s", instanceID)
		}
		if err := preflightSIPTransport(chain.Config); err != nil {
			return fmt.Errorf("invalid endpoint for instance %s: %w", instanceID, err)
		}
	}

	// 생성된 인스턴스를 추적 (실패 시 정리용)
	var createdInstances []*ManagedInstance
	reservedEndpoints, err := reserveCustomLocalEndpoints(ctx, graph)
	if err != nil {
		return err
	}

	for instanceID, chain := range graph.Instances {
		dns, err := registeredDNsForChain(chain)
		if err != nil {
			for _, inst := range createdInstances {
				if inst.cancel != nil {
					inst.cancel()
				}
			}
			return fmt.Errorf("invalid DN range for instance %s: %w", instanceID, err)
		}
		for _, dn := range dns {
			if existingID, exists := im.dnToID[dn]; exists {
				for _, inst := range createdInstances {
					if inst.cancel != nil {
						inst.cancel()
					}
				}
				return fmt.Errorf("duplicate DN %q for instances %s and %s", dn, existingID, instanceID)
			}
		}

		uaOptions := []sipgo.UserAgentOption{sipgo.WithUserAgentParser(sipWireParser)}
		var listenerTLS *tls.Config
		if secureSIPTransport(normalizeTransport(chain.Config.PBXTransport)) {
			outbound, listener, err := loadSIPTLSConfigs(chain.Config)
			if err != nil {
				return fmt.Errorf("configure TLS for instance %s: %w", instanceID, err)
			}
			uaOptions = append(uaOptions, sipgo.WithUserAgenTLSConfig(outbound))
			listenerTLS = listener
		}

		transport, bindHost, externalHost, err := resolveInstanceEndpoint(ctx, chain.Config)
		if err != nil {
			for _, inst := range createdInstances {
				if inst.cancel != nil {
					inst.cancel()
				}
			}
			return fmt.Errorf("invalid endpoint for instance %s: %w", instanceID, err)
		}
		mediaExternalIP, err := resolveMediaExternalIP(chain.Config, externalHost)
		if err != nil {
			return fmt.Errorf("resolve local media address for instance %s: %w", instanceID, err)
		}

		var port int
		var loopback *loopbackSIPListener
		if _, linked := loopbackEndpoints[instanceID]; linked {
			loopback, port, err = bindLoopbackSIPListener(chain.Config, bindHost, reservedEndpoints, im.maxRetries)
			if err == nil {
				defer func() {
					if createErr != nil {
						_ = loopback.Close()
					}
				}()
			}
		} else {
			port, err = im.allocatePortForConfig(chain.Config, transport, bindHost, reservedEndpoints, instanceID)
		}
		if err != nil {
			// 실패 시 이미 생성된 인스턴스 정리
			for _, inst := range createdInstances {
				if inst.cancel != nil {
					inst.cancel()
				}
			}
			return fmt.Errorf("failed to allocate port for instance %s: %w", instanceID, err)
		}
		externalHost, externalPort := advertisedSIPEndpoint(chain.Config, externalHost, port)
		listenerTransport := transport
		udpListenAddr := ""
		wildcardUDP := false
		if transport == "udp" {
			bindIP := net.ParseIP(bindHost)
			listenerTransport = udpBindNetwork(bindIP)
			wildcardUDP = bindIP.IsUnspecified()
			if bindIP != nil {
				bindHost = bindIP.String()
			}
			udpListenAddr = net.JoinHostPort(bindHost, strconv.Itoa(port))
		}

		var traffic *poolTraffic
		observer := im.packetObserver
		if chain.Pool != nil {
			traffic = &poolTraffic{PacketObserver: observer}
			observer = traffic
		}
		var registrar *wsRegistrar
		if chain.Config.WSPeerDN != "" {
			if !domain.IsWebSocketTransport(transport) || bindHost != "127.0.0.1" || !chain.Config.UseCustomLocalEndpoint || chain.Config.LocalPort != port || chain.Config.Register || len(chain.StartNodes) != 1 {
				return fmt.Errorf("invalid WebSocket listener for %s", instanceID)
			}
			registrar = newWSRegistrar(chain, listenerTLS)
			uaOptions = append(uaOptions, sipgo.WithUserAgentTransactionLayerOptions(sip.WithTransactionLayerTerminateOnConnClose()))
		}
		if isSIPStreamTransport(transport) {
			layerOptions := []sip.TransportLayerOption{func(layer *sip.TransportLayer) {
				layer.OnMessage(func(msg sip.Message) {
					observed := time.Now()
					if !isTraceableCallMessage(msg) {
						return
					}
					im.mu.Lock()
					trace := im.traceFn
					_, active := im.instances[instanceID]
					im.mu.Unlock()
					if trace != nil && active {
						im.awaitInitialInviteTrace(msg)
						raw := msg.String()
						if traffic != nil {
							traffic.ObserveNetworkBytes(len(raw), false)
						}
						trace(observed, instanceID, "received", msg, sipTraceWire{socket: msg.ReceivedOn(), raw: raw, rewritten: true})
					}
				})
			}}
			if domain.IsWebSocketTransport(transport) {
				path := chain.Config.WSPath
				websocket := &sip.TransportWS{
					DialURI:      func(host string) string { return transport + "://" + host + path },
					WriteTimeout: 10 * time.Second,
				}
				if registrar != nil {
					websocket.ListenPath = path
					layerOptions = append(layerOptions, sip.WithWebSocketRequestConnection(registrar.requestConnection))
				}
				var transports sip.TransportsConfig
				if transport == "wss" {
					transports.WSS = &sip.TransportWSS{TransportWS: websocket}
				} else {
					transports.WS = websocket
				}
				layerOptions = append(layerOptions, sip.WithTransportLayerTransports(transports))
			}
			uaOptions = append(uaOptions, sipgo.WithUserAgentTransportLayerOptions(layerOptions...))
		}
		ua, err := sipgo.NewUA(uaOptions...)
		if err != nil {
			// 실패 시 이미 생성된 인스턴스 정리
			for _, inst := range createdInstances {
				if inst.cancel != nil {
					inst.cancel()
				}
			}
			return fmt.Errorf("failed to create UA for instance %s: %w", instanceID, err)
		}

		// 코덱 문자열 → media.Codec 변환
		codecs := stringToCodecs(chain.Config.Codecs)

		// diago 인스턴스 생성 (127.0.0.1에 바인딩)
		var logger *slog.Logger
		if im.ctx != nil && im.loggerFn != nil {
			logger = im.loggerFn(im.ctx, instanceID)
		}

		mediaSRTP := 0
		if chain.Config.SRTP {
			mediaSRTP = 1
		}
		contactUser := ""
		if domain.IsWebSocketTransport(transport) || im.ctx != nil && ports.TransferChecks(im.ctx) {
			contactUser = strings.TrimSpace(chain.Config.DN)
		}
		options := []diago.DiagoOption{
			diago.WithTransport(diago.Transport{
				Transport:       listenerTransport,
				BindHost:        bindHost,
				BindPort:        port,
				ExternalHost:    externalHost,
				ExternalPort:    externalPort,
				ContactUser:     contactUser,
				TLSConf:         listenerTLS,
				MediaSRTP:       mediaSRTP,
				MediaExternalIP: mediaExternalIP,
				RewriteContact:  true,
			}),
			diago.WithMediaConfig(diago.MediaConfig{
				Codecs:         codecs,
				PacketObserver: observer,
			}),
		}
		if logger != nil {
			options = append(options, diago.WithLogger(logger))
		}
		if loopback != nil || registrar != nil {
			serverLogger := logger
			if serverLogger == nil {
				serverLogger = sip.DefaultLogger()
			}
			server, err := sipgo.NewServer(ua, sipgo.WithServerLogger(serverLogger))
			if err != nil {
				_ = ua.Close()
				return fmt.Errorf("create SIP server for instance %s: %w", instanceID, err)
			}
			if registrar != nil {
				registrar.server = server
				server.OnRegister(registrar.register)
			} else {
				loopback.server = server
			}
			options = append(options, diago.WithServer(server))
		}
		profileSocket := sipProfileSocket(chain.Config)
		if listenerTLS != nil || (isSIPStreamTransport(transport) && profileSocket) || wildcardUDP ||
			(transport == "udp" && externalHost == bindHost && externalPort != port) {
			clientOpts := []sipgo.ClientOption{sipgo.WithClientNAT()}
			if listenerTLS != nil && registrar == nil {
				clientOpts = append(clientOpts, withSIPTLSRequests(chain.Config, port))
			}
			if udpListenAddr != "" {
				clientOpts = append(clientOpts, sipgo.WithClientConnectionAddr(udpListenAddr))
			} else if profileSocket {
				if local := sipProfileClientAddress(transport, bindHost, port); local != nil {
					clientOpts = append(clientOpts, local)
				}
			}
			if logger != nil {
				clientOpts = append(clientOpts, sipgo.WithClientLogger(logger))
			}
			if externalHost != bindHost || chain.Config.NATSIPIP != "" || wildcardUDP {
				clientOpts = append(clientOpts, sipgo.WithClientHostname(externalHost), sipgo.WithClientPort(externalPort))
			}
			client, err := sipgo.NewClient(ua, clientOpts...)
			if err != nil {
				_ = ua.Close()
				return fmt.Errorf("create %s client for instance %s: %w", transport, instanceID, err)
			}
			options = append(options, diago.WithClient(client))
		}

		managedInst := &ManagedInstance{
			traffic:       traffic,
			Config:        chain.Config,
			SIPUA:         ua,
			Port:          port,
			udpListenAddr: udpListenAddr,
			loopback:      loopback,
			registrar:     registrar,
		}
		if chain.Pool != nil && chain.Pool.PoolRole == domain.PoolRoleUAS {
			managedInst.incomingCh = make(chan incomingCall)
			managedInst.receiverDone = make(chan struct{})
		} else {
			managedInst.incomingCh = make(chan incomingCall, 4)
		}
		if chain.Config.HasRedundantRegistration() {
			managedInst.sharedSIPHost = externalHost
		}
		if chain.Config.Register && chain.Pool == nil && chain.Config.NATSIPIP != "" {
			managedInst.wan = &wanAdvertisement{}
			if listenerTLS != nil {
				managedInst.wan.certificate = &listenerTLS.Certificates[0]
			}
			options = append(options, diago.WithDialogAdvertisement(func() diago.DialogAdvertisement {
				host, mediaIP, client := managedInst.wan.load()
				return diago.DialogAdvertisement{SIPHost: host, MediaIP: mediaIP, Client: client}
			}))
		}
		if im.ctx != nil && ports.RingGroupChecks(im.ctx) {
			managedInst.ringGroupSends = im.ringGroupSends
		}
		if im.ctx != nil && ports.PRACKChecks(im.ctx) {
			managedInst.prackSends = im.prackSends
		}
		if im.sessionSends != nil && (ports.SessionTimerChecks(ctx) || managedInst.terminalSessionTimerEnabled()) {
			managedInst.sessionSends = im.sessionSends
		}
		profileStream := isSIPStreamTransport(transport) && chain.Config.NATSIPIP != ""
		if profileStream || managedInst.sessionSends != nil {
			options = append(options, diago.WithRequestSendObserver(func(req *sip.Request) func() {
				stopTrace := func() {}
				if profileStream {
					addSIPContactTransport(req.Contact(), chain.Config.NATSIPIP, transport)
					stopTrace = im.trackStreamSend(instanceID, req)
				}
				if managedInst.sessionSends == nil {
					return stopTrace
				}
				stopSession := managedInst.sessionSends.begin(instanceID, req)
				return func() {
					stopSession()
					stopTrace()
				}
			}))
		}
		managedInst.initDiago(logger, options...)

		im.instances[instanceID] = managedInst
		for _, dn := range dns {
			im.dnToID[dn] = instanceID
		}
		createdInstances = append(createdInstances, managedInst)
	}

	activeSIPTraceManagers.Store(im, struct{}{})

	return nil
}

func reserveCustomLocalEndpoints(ctx context.Context, graph *ExecutionGraph) (map[localEndpointKey]string, error) {
	reserved := make(map[localEndpointKey]string)
	if graph == nil {
		return reserved, nil
	}

	for instanceID, chain := range graph.Instances {
		if chain == nil || !chain.Config.UseCustomLocalEndpoint || chain.Config.LocalPort <= 0 {
			continue
		}

		transport, bindHost, _, err := resolveInstanceEndpoint(ctx, chain.Config)
		if err != nil {
			return nil, fmt.Errorf("invalid endpoint for instance %s: %w", instanceID, err)
		}
		key := localEndpointKey{transport: sipSocketTransport(transport), bindHost: bindHost, port: chain.Config.LocalPort}
		if existingID, exists := reserved[key]; exists {
			return nil, fmt.Errorf("configured local endpoint %s:%d/%s already reserved by instance %s", bindHost, chain.Config.LocalPort, transport, existingID)
		}
		reserved[key] = instanceID
	}

	return reserved, nil
}

func resolveInstanceEndpoint(ctx context.Context, config SipInstanceConfig) (string, string, string, error) {
	transport, err := configuredSIPTransport(config)
	if err != nil {
		return "", "", "", err
	}

	bindHost, localHost := resolveLocalSIPHosts(ctx, config)
	return transport, bindHost, localHost, ctx.Err()
}

func resolveLocalSIPHosts(ctx context.Context, config SipInstanceConfig) (string, string) {
	bindHost := resolveBindHost(config)
	// When bindHost is "0.0.0.0", diago internally resolves the real outbound
	// interface IP via ResolveInterfacesIP and passes it to sipgo's client as
	// WithClientConnectionAddr(resolvedIP:bindPort). This causes a bind conflict
	// because the wildcard listen socket (0.0.0.0:port) already owns that
	// interface:port combination. Fix: pin BindHost to the actual outbound IP
	// so the listen socket and client transport share the same address.
	localHost := resolveExternalHost(ctx, config, bindHost)
	if bindHost == "0.0.0.0" && localHost != "" && localHost != "0.0.0.0" {
		bindHost = localHost
	}

	return bindHost, localHost
}

func registeredDNsForChain(chain *InstanceChain) ([]string, error) {
	if chain == nil {
		return nil, nil
	}
	if chain.Config.Kind == "trunk" {
		return nil, nil
	}
	if chain.Pool != nil {
		return expandDNRange(chain.Pool.StartDN, chain.Pool.EndDN)
	}

	dn := strings.TrimSpace(chain.Config.DN)
	if dn == "" {
		return nil, nil
	}
	return []string{dn}, nil
}

// allocatePort는 사용 가능한 포트를 찾아 반환한다
func normalizeTransport(transport string) string {
	transport = strings.ToLower(strings.TrimSpace(transport))
	if transport == "" {
		return "udp"
	}
	return transport
}

func (im *InstanceManager) allocatePort(transport string, bindHost string) (int, error) {
	return im.allocatePortAvoidingReserved(transport, bindHost, nil)
}

func (im *InstanceManager) allocatePortAvoidingReserved(transport string, bindHost string, reserved map[localEndpointKey]string) (int, error) {
	transport = sipSocketTransport(normalizeTransport(transport))
	if strings.TrimSpace(bindHost) == "" {
		bindHost = "127.0.0.1"
	}

	for i := 0; i < im.maxRetries; i++ {
		port := im.nextPort + (i * 2)
		if _, exists := reserved[localEndpointKey{transport: transport, bindHost: bindHost, port: port}]; exists {
			continue
		}

		// 포트 가용성 테스트
		addr := net.JoinHostPort(bindHost, strconv.Itoa(port))

		var closeFn func() error
		switch transport {
		case "tcp":
			ln, err := listenStream("tcp", addr)
			if err != nil {
				if errors.Is(err, syscall.EPERM) || errors.Is(err, syscall.EACCES) || os.IsPermission(err) {
					im.nextPort = port + 2
					return port, nil
				}
				continue
			}
			closeFn = ln.Close
		case "udp":
			conn, err := listenPacket(udpBindNetwork(net.ParseIP(bindHost)), addr)
			if err != nil {
				if errors.Is(err, syscall.EPERM) || errors.Is(err, syscall.EACCES) || os.IsPermission(err) {
					im.nextPort = port + 2
					return port, nil
				}
				continue
			}
			closeFn = conn.Close
		default:
			return 0, fmt.Errorf("unsupported transport: %s", transport)
		}

		_ = closeFn()
		im.nextPort = port + 2
		return port, nil
	}

	return 0, fmt.Errorf("failed to allocate port after %d retries", im.maxRetries)
}

func (im *InstanceManager) allocatePortForConfig(config SipInstanceConfig, transport string, bindHost string, reserved map[localEndpointKey]string, instanceID string) (int, error) {
	transport = sipSocketTransport(normalizeTransport(transport))
	if strings.TrimSpace(bindHost) == "" {
		bindHost = "127.0.0.1"
	}

	if config.UseCustomLocalEndpoint && config.LocalPort > 0 {
		key := localEndpointKey{transport: transport, bindHost: bindHost, port: config.LocalPort}
		if existingID, exists := reserved[key]; exists && existingID != instanceID {
			return 0, fmt.Errorf("configured local endpoint %s:%d/%s already reserved by instance %s", bindHost, config.LocalPort, transport, existingID)
		}
		if err := assertPortAvailable(transport, bindHost, config.LocalPort); err != nil {
			return 0, err
		}
		if reserved != nil {
			reserved[key] = instanceID
		}
		return config.LocalPort, nil
	}

	port, err := im.allocatePortAvoidingReserved(transport, bindHost, reserved)
	if err != nil {
		return 0, err
	}
	if reserved != nil {
		reserved[localEndpointKey{transport: transport, bindHost: bindHost, port: port}] = instanceID
	}
	return port, nil
}

func assertPortAvailable(transport string, bindHost string, port int) error {
	transport = sipSocketTransport(normalizeTransport(transport))
	if strings.TrimSpace(bindHost) == "" {
		bindHost = "127.0.0.1"
	}

	addr := net.JoinHostPort(bindHost, strconv.Itoa(port))
	switch transport {
	case "tcp":
		ln, err := listenStream("tcp", addr)
		if err != nil {
			return fmt.Errorf("configured local port %d is unavailable: %w", port, err)
		}
		return ln.Close()
	case "udp":
		conn, err := listenPacket(udpBindNetwork(net.ParseIP(bindHost)), addr)
		if err != nil {
			return fmt.Errorf("configured local port %d is unavailable: %w", port, err)
		}
		return conn.Close()
	default:
		return fmt.Errorf("unsupported transport: %s", transport)
	}
}

// StartServing starts each managed SIP listener and waits until it is ready.
func (im *InstanceManager) StartServing(ctx context.Context) error {
	return im.startServing(ctx, ctx)
}

func (im *InstanceManager) startServing(ctx, lifetime context.Context) error {
	im.mu.Lock()
	defer im.mu.Unlock()

	for instanceID, inst := range im.instances {
		if err := ctx.Err(); err != nil {
			return err
		}
		instCtx, instCancel := context.WithCancel(lifetime)
		inst.serveCtx = instCtx
		inst.cancel = instCancel

		stop := context.AfterFunc(ctx, instCancel)
		err := inst.serve(instCtx)
		stop()
		if ctx.Err() != nil {
			err = ctx.Err()
		}
		if err != nil {
			inst.cancel = nil
			instCancel()
			return fmt.Errorf("instance %s failed to start listener: %w", instanceID, err)
		}
	}

	return nil
}

func (inst *ManagedInstance) initDiago(logger *slog.Logger, options ...diago.DiagoOption) {
	inst.UA = diago.NewDiago(inst.SIPUA, append(options,
		diago.WithServerRequestMiddleware(inst.sipMiddleware(logger)),
		diago.WithNotifyHandler(inst.handleScenarioNotify),
		diago.WithStandaloneReferHandler(inst.handleStandaloneRefer),
	)...)
}

func (inst *ManagedInstance) sipMiddleware(logger *slog.Logger) func(sipgo.RequestHandler) sipgo.RequestHandler {
	middleware := inst.requestMiddleware(logger)
	if inst.registrar != nil {
		return func(next sipgo.RequestHandler) sipgo.RequestHandler {
			handler := middleware(next)
			return func(req *sip.Request, tx sip.ServerTransaction) {
				if !inst.registrar.accept(req, tx) {
					if !req.IsAck() {
						_ = tx.Respond(sip.NewResponseFromRequest(req, 403, "Forbidden", nil))
					}
					return
				}
				handler(req, tx)
			}
		}
	}
	transport := normalizeTransport(inst.Config.PBXTransport)
	if inst.Config.NATSIPIP == "" || !isSIPStreamTransport(transport) {
		return middleware
	}
	return func(next sipgo.RequestHandler) sipgo.RequestHandler {
		handler := middleware(next)
		return func(req *sip.Request, tx sip.ServerTransaction) {
			if req.IsInvite() {
				tx = advertisedContactTransaction{ServerTransaction: tx, host: inst.Config.NATSIPIP, transport: transport}
			}
			handler(req, tx)
		}
	}
}

func (inst *ManagedInstance) serve(ctx context.Context) error {
	handle := func(dialog *diago.DialogServerSession) {
		if !ports.PRACKChecks(ctx) && diago.Has100rel(dialog.InviteRequest, "Require") {
			_ = dialog.Respond(sip.StatusBadExtension, "Bad Extension", nil, sip.NewHeader("Unsupported", "100rel"))
			return
		}
		if !ports.SessionTimerChecks(ctx) && !inst.terminalSessionTimerEnabled() && diago.ParseSessionTimerHeaders(dialog.InviteRequest).RequiresTimer {
			_ = dialog.Respond(sip.StatusBadExtension, "Bad Extension", nil, sip.NewHeader("Unsupported", "timer"))
			return
		}
		inst.trackSIPInfoDialog(dialog)
		forwardIncomingDialog(ctx, inst.incomingCh, inst.receiverDone, dialog)
	}
	if inst.registrar != nil {
		inst.UA.HandleFunc(handle)
		return inst.registrar.serve(ctx)
	}
	if inst.loopback != nil {
		inst.UA.HandleFunc(handle)
		return inst.loopback.serve(ctx)
	}
	return inst.UA.ServeBackground(ctx, handle)
}

func forwardIncomingDialog(serveCtx context.Context, incomingCh chan<- incomingCall, receiverDone <-chan struct{}, inDialog *diago.DialogServerSession) {
	if inDialog == nil {
		return
	}

	dialogCtx := inDialog.Context()
	if dialogCtx == nil {
		return
	}

	select {
	case incomingCh <- incomingCall{dialog: inDialog, receivedAt: time.Now()}:
	case <-receiverDone:
		stop := abortPhoneResponse(serveCtx, inDialog, 3*time.Second)
		defer stop()
		if err := inDialog.Respond(sip.StatusBusyHere, "Busy Here", nil); err != nil {
			inDialog.Abort(err)
		}
		return
	case <-serveCtx.Done():
		return
	case <-dialogCtx.Done():
		return
	}

	waitForIncomingDialogExit(serveCtx, dialogCtx)
}

func waitForIncomingDialogExit(serveCtx context.Context, dialogCtx context.Context) {
	if dialogCtx == nil {
		return
	}

	select {
	case <-dialogCtx.Done():
	case <-serveCtx.Done():
	}
}

func (im *InstanceManager) traceWrite(observed time.Time, socket sip.SocketInfo, sipmsg []byte) {
	if bytes.HasPrefix(sipmsg, []byte("INVITE ")) {
		if msg, err := sipWireParser.ParseSIP(sipmsg); err == nil {
			if callID := msg.CallID(); callID != nil {
				defer im.completeInviteTrace(callID.Value())
			}
		}
	}
	if isSIPStreamTransport(socket.Transport) {
		im.traceTCPWrite(observed, socket, sipmsg)
		return
	}
	im.handleSIPTrace(observed, "sent", socket, sipmsg)
}

func (im *InstanceManager) completeInviteTrace(callID string) {
	if value, exists := im.inviteWrites.LoadAndDelete(callID); exists {
		close(value.(chan struct{}))
	}
}

func (im *InstanceManager) awaitInitialInviteTrace(msg sip.Message) {
	var key string
	switch message := msg.(type) {
	case *sip.Request:
		if !message.IsInvite() {
			return
		}
		key = inviteCorrelationToken(message)
	case *sip.Response:
		if cseq := message.CSeq(); cseq == nil || cseq.MethodName != sip.INVITE {
			return
		}
	}
	if key == "" {
		if id := msg.CallID(); id != nil {
			key = id.Value()
		}
	}
	if key != "" {
		if value, exists := im.inviteWrites.Load(key); exists {
			<-value.(chan struct{})
		}
	}
}

func (im *InstanceManager) trackStreamSend(instanceID string, req *sip.Request) func() {
	if via := req.Via(); via != nil {
		if branch := via.Params.GetOr("branch", ""); branch != "" {
			im.streamTraceSends.Store(branch, instanceID)
			return func() { im.streamTraceSends.Delete(branch) }
		}
	}
	return func() {}
}

func (im *InstanceManager) traceTCPWrite(observed time.Time, endpoint sip.SocketInfo, raw []byte) {
	msg, err := sipWireParser.ParseSIP(raw)
	if err != nil || !isTraceableCallMessage(msg) {
		return
	}
	via := msg.Via()
	if via == nil {
		return
	}
	transport := normalizeTransport(endpoint.Transport)
	port, _ := parseTracePort(endpoint.LocalAddr)
	im.mu.Lock()
	if req, ok := msg.(*sip.Request); ok && req.Method == sip.REGISTER && im.hasAdvertisedRegisterContact(req.Contact(), transport) {
		im.mu.Unlock()
		return
	}
	cachedID := im.tcpTraceOwners[endpoint]
	instanceID := cachedID
	if _, request := msg.(*sip.Request); request {
		if owner, observed := im.streamTraceSends.Load(via.Params.GetOr("branch", "")); observed {
			instanceID = owner.(string)
		}
	}
	trace := im.traceFn
	if instanceID == "" && trace != nil {
		instanceID = im.tcpTraceInstance(port, transport)
		if req, ok := msg.(*sip.Request); ok && instanceID == "" {
			if contact := req.Contact(); contact != nil {
				instanceID = im.tcpTraceInstance(contact.Address.Port, transport)
			}
		}
	}
	if instanceID != "" && instanceID != cachedID && trace != nil {
		if im.tcpTraceOwners == nil {
			im.tcpTraceOwners = make(map[sip.SocketInfo]string)
		}
		im.tcpTraceOwners[endpoint] = instanceID
	}
	if inst := im.instances[instanceID]; inst != nil && inst.traffic != nil {
		inst.traffic.ObserveNetworkBytes(len(raw), true)
	}
	im.mu.Unlock()
	if instanceID != "" && trace != nil {
		trace(observed, instanceID, "sent", msg, sipTraceWire{socket: endpoint, raw: string(raw)})
	}
}

func (im *InstanceManager) hasAdvertisedRegisterContact(contact *sip.ContactHeader, transport string) bool {
	if contact == nil {
		return false
	}
	host := strings.Trim(contact.Address.Host, "[]")
	for _, inst := range im.instances {
		if inst.Config.NATSIPIP != host || normalizeTransport(inst.Config.PBXTransport) != transport {
			continue
		}
		_, port := advertisedSIPEndpoint(inst.Config, "", inst.Port)
		if port == contact.Address.Port {
			return true
		}
	}
	return false
}

func (im *InstanceManager) tcpTraceInstance(port int, transport string) string {
	for id, inst := range im.instances {
		if inst.Port == port && normalizeTransport(inst.Config.PBXTransport) == transport {
			return id
		}
	}
	return ""
}

func (im *InstanceManager) handleSIPTrace(observed time.Time, direction string, socket sip.SocketInfo, sipmsg []byte) {
	instanceID, traceFn, managedRegister, traffic := im.resolveTraceTarget(socket.LocalAddr)
	if traffic != nil {
		traffic.ObserveNetworkBytes(len(sipmsg), direction == "sent")
	}
	if instanceID == "" || traceFn == nil {
		return
	}
	if observer := im.packetObserver; observer != nil && observer.Enabled() && strings.EqualFold(socket.Transport, "UDP") {
		src, _ := netip.ParseAddrPort(socket.LocalAddr)
		dst, _ := netip.ParseAddrPort(socket.RemoteAddr)
		if direction == "received" {
			src, dst = dst, src
		}
		observer.ObserveUDP(observed, src, dst, sipmsg)
	}

	msg, err := sipWireParser.ParseSIP(sipmsg)
	if err != nil {
		traceFn(observed, instanceID, direction, nil, sipTraceWire{socket: socket, raw: string(sipmsg)})
		return
	}
	if !isTraceableCallMessage(msg) {
		return
	}
	if cseq := msg.CSeq(); managedRegister && cseq != nil && cseq.MethodName == sip.REGISTER {
		return
	}

	if direction == "received" {
		im.awaitInitialInviteTrace(msg)
	}
	traceFn(observed, instanceID, direction, msg, sipTraceWire{socket: socket, raw: string(sipmsg)})
}

func (im *InstanceManager) resolveTraceTarget(laddr string) (string, sipTraceHandler, bool, *poolTraffic) {
	port, err := parseTracePort(laddr)
	if err != nil {
		return "", nil, false, nil
	}

	im.mu.Lock()
	defer im.mu.Unlock()

	for instanceID, inst := range im.instances {
		if inst.Port == port && normalizeTransport(inst.Config.PBXTransport) == "udp" {
			return instanceID, im.traceFn, sipProfileSocket(inst.Config), inst.traffic
		}
	}

	return "", nil, false, nil
}

func parseTracePort(addr string) (int, error) {
	_, portStr, err := net.SplitHostPort(strings.TrimSpace(addr))
	if err != nil {
		return 0, err
	}

	return strconv.Atoi(portStr)
}

func isTraceableCallMessage(msg sip.Message) bool {
	switch m := msg.(type) {
	case *sip.Request:
		switch m.Method {
		case sip.INVITE, sip.ACK, sip.BYE, sip.CANCEL, sip.REFER, sip.NOTIFY, sip.INFO, sip.UPDATE, sip.PRACK, sip.REGISTER:
			return true
		default:
			return false
		}
	case *sip.Response:
		if cseq := m.CSeq(); cseq != nil {
			switch cseq.MethodName {
			case sip.INVITE, sip.ACK, sip.BYE, sip.CANCEL, sip.REFER, sip.NOTIFY, sip.INFO, sip.UPDATE, sip.PRACK, sip.REGISTER:
				return true
			}
		}
		return false
	default:
		return false
	}
}

func buildRegisterRecipient(config SipInstanceConfig) (sip.Uri, diago.RegisterOptions, error) {
	if strings.TrimSpace(config.DN) == "" {
		return sip.Uri{}, diago.RegisterOptions{}, fmt.Errorf("register requires DN")
	}

	transport, err := configuredSIPTransport(config)
	if err != nil {
		return sip.Uri{}, diago.RegisterOptions{}, err
	}

	host := strings.TrimSpace(config.PBXHost)
	if host == "" {
		return sip.Uri{}, diago.RegisterOptions{}, fmt.Errorf("register requires PBX host")
	}

	var recipient sip.Uri
	if err := sip.ParseUri(outboundURI("", host, strings.TrimSpace(config.PBXPort), transport), &recipient); err != nil {
		return sip.Uri{}, diago.RegisterOptions{}, fmt.Errorf("failed to parse register recipient: %w", err)
	}

	interval := time.Duration(config.RegisterIntervalSeconds) * time.Second
	if interval <= 0 {
		interval = 300 * time.Second
	}

	opts := diago.RegisterOptions{
		Username:      config.DN,
		Expiry:        interval,
		RetryInterval: interval,
	}
	if username, password, ok := resolveRegisterDigestAuth(config); ok {
		opts.Username = username
		opts.Password = password
	}

	return recipient, opts, nil
}

func (im *InstanceManager) registrationTraceFallback(cfg SipInstanceConfig) sipTraceHandler {
	stream := isSIPStreamTransport(normalizeTransport(cfg.PBXTransport))
	if stream && cfg.NATSIPIP == "" || !stream && !sipProfileSocket(cfg) {
		return nil
	}
	im.mu.Lock()
	trace := im.traceFn
	im.mu.Unlock()
	if !stream || trace == nil {
		return trace
	}
	return func(observed time.Time, instanceID, direction string, msg sip.Message, wire sipTraceWire) {
		if direction == "sent" {
			trace(observed, instanceID, direction, msg, wire)
		}
	}
}

func (im *InstanceManager) StartRegistration(ctx context.Context, instanceID string, keepAlive bool) (<-chan error, error) {
	errCh, _, err := im.startRegistration(ctx, instanceID, keepAlive)
	return errCh, err
}

func (im *InstanceManager) startRegistration(ctx context.Context, instanceID string, keepAlive bool) (<-chan error, []registrationOutcome, error) {
	inst, err := im.GetInstance(instanceID)
	if err != nil {
		return nil, nil, err
	}
	if !inst.Config.Register {
		return nil, nil, nil
	}

	if inst.Config.HasRedundantRegistration() {
		outcomes, err := im.startRegistrarPair(ctx, inst)
		return nil, outcomes, err
	}

	recipient, opts, err := buildRegisterRecipient(inst.Config)
	if err != nil {
		return nil, nil, err
	}

	inst.traceFn = im.registrationTraceFallback(inst.Config)
	tx, err := newRegisterTransaction(ctx, inst, recipient, opts)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to create register transaction: %w", err)
	}
	if err := tx.Register(ctx); err != nil {
		var outcomes []registrationOutcome
		if !registrationCanceled(ctx, err) {
			outcomes = []registrationOutcome{newRegistrationOutcome(inst.Config.DN, recipient, tx, err)}
		}
		_ = tx.Close()
		return nil, outcomes, fmt.Errorf("initial register failed: %w", err)
	}
	outcomes := []registrationOutcome{newRegistrationOutcome(inst.Config.DN, recipient, tx, nil)}

	im.mu.Lock()
	inst.registerTx = tx
	inst.registerTxs = append(inst.registerTxs, registerTransactionEntry{dn: inst.Config.DN, tx: tx})
	if managed, ok := tx.(*managedRegisterTransaction); ok && inst.Config.MonitorEnabled {
		inst.stopMonitor = managed.startMonitor(ctx, &inst.Config, "primary", im.monitorEvent, inst.wan)
	}
	im.mu.Unlock()

	if !keepAlive {
		return nil, outcomes, nil
	}

	errCh := make(chan error, 1)
	go func() {
		defer close(errCh)
		if err := tx.QualifyLoop(ctx); err != nil && !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
			errCh <- err
		}
	}()

	return errCh, outcomes, nil
}

func (im *InstanceManager) StartPoolRegistrationTx(ctx context.Context, instanceID string, dn string) (registerTransaction, error) {
	tx, _, err := im.startPoolRegistrationTx(ctx, instanceID, dn)
	return tx, err
}

func (im *InstanceManager) startPoolRegistrationTx(ctx context.Context, instanceID string, dn string) (registerTransaction, *registrationOutcome, error) {
	inst, err := im.GetInstance(instanceID)
	if err != nil {
		return nil, nil, err
	}
	if !inst.Config.Register {
		return nil, nil, nil
	}

	var recipient sip.Uri
	var tx registerTransaction
	failed := func(err error) (registerTransaction, *registrationOutcome, error) {
		var outcome *registrationOutcome
		if !registrationCanceled(ctx, err) {
			outcome = new(newRegistrationOutcome(dn, recipient, tx, err))
		}
		if tx != nil {
			_ = tx.Close()
		}
		return nil, outcome, err
	}

	poolConfig := inst.Config
	if err := selectRegistrationDN(&poolConfig, dn); err != nil {
		return failed(err)
	}

	var opts diago.RegisterOptions
	recipient, opts, err = buildRegisterRecipient(poolConfig)
	if err != nil {
		return failed(err)
	}

	registrationIdentity := &ManagedInstance{
		Config: poolConfig, SIPUA: inst.SIPUA, Port: inst.Port,
		udpListenAddr: inst.udpListenAddr,
		traceFn:       im.registrationTraceFallback(poolConfig),
	}
	tx, err = newRegisterTransaction(ctx, registrationIdentity, recipient, opts)
	if err != nil {
		tx = nil
		return failed(fmt.Errorf("failed to create register transaction: %w", err))
	}
	if err := im.waitForRegistrationSlot(ctx, inst); err != nil {
		return failed(err)
	}
	if err := tx.Register(ctx); err != nil {
		return failed(fmt.Errorf("initial register failed: %w", err))
	}
	outcome := new(newRegistrationOutcome(dn, recipient, tx, nil))

	im.mu.Lock()
	if inst.registerTx == nil {
		inst.registerTx = tx
	}
	inst.registerTxs = append(inst.registerTxs, registerTransactionEntry{dn: dn, tx: tx})
	im.mu.Unlock()

	return tx, outcome, nil
}

func (im *InstanceManager) StartPoolRegistration(ctx context.Context, instanceID string, dn string, keepAlive bool) (<-chan error, error) {
	tx, err := im.StartPoolRegistrationTx(ctx, instanceID, dn)
	if err != nil || tx == nil {
		return nil, err
	}

	if !keepAlive {
		return nil, nil
	}

	errCh := make(chan error, 1)
	go func() {
		defer close(errCh)
		if err := tx.QualifyLoop(ctx); err != nil && !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
			errCh <- err
		}
	}()

	return errCh, nil
}

type managedRegisterTransaction struct {
	instanceID  string
	device      bool
	traceFn     sipTraceHandler
	opts        diago.RegisterOptions
	origin      *sip.Request
	client      *sipgo.Client
	expiry      time.Duration
	cseq        uint32
	authUser    string
	refreshMu   sync.Mutex
	refreshCtx  context.Context
	stopRefresh context.CancelFunc
}

func newManagedRegisterTransaction(ctx context.Context, inst *ManagedInstance, recipient sip.Uri, opts diago.RegisterOptions) (*managedRegisterTransaction, error) {
	client, req, err := buildRegisterClientRequest(ctx, inst, recipient, opts)
	if err != nil {
		return nil, err
	}

	refreshCtx, stopRefresh := context.WithCancel(context.Background())
	return &managedRegisterTransaction{
		instanceID:  inst.Config.ID,
		traceFn:     inst.traceFn,
		opts:        opts,
		origin:      req,
		client:      client,
		refreshCtx:  refreshCtx,
		stopRefresh: stopRefresh,
	}, nil
}

func buildRegisterClientRequest(ctx context.Context, inst *ManagedInstance, recipient sip.Uri, opts diago.RegisterOptions) (*sipgo.Client, *sip.Request, error) {
	transport, err := prepareOutboundRecipient(&recipient, inst.Config)
	if err != nil {
		return nil, nil, err
	}
	localHost := inst.sharedSIPHost
	if localHost == "" {
		_, localHost = resolveLocalSIPHosts(ctx, inst.Config)
	}
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	contactHost, contactPort := inst.advertisedSIPEndpoint(localHost)
	contactURI := sipContactURI(inst.Config.DN, contactHost, contactPort, transport)
	client, err := inst.newRequestClient(transport, contactURI)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to create register client: %w", err)
	}

	config := inst.Config
	if config.HasRedundantRegistration() {
		config.PBXHost = recipient.Host
	}
	aor, err := buildRegisterAddressOfRecord(config)
	if err != nil {
		_ = client.Close()
		return nil, nil, err
	}

	fromParams := sip.NewParams()
	fromParams.Add("tag", sip.GenerateTagN(16))

	req := sip.NewRequest(sip.REGISTER, recipient)
	req.SetTransport(strings.ToUpper(transport))
	req.AppendHeader(&sip.FromHeader{
		DisplayName: inst.Config.DN,
		Address:     aor,
		Params:      fromParams,
	})
	req.AppendHeader(&sip.ToHeader{
		Address: aor,
	})
	req.AppendHeader(&sip.ContactHeader{
		Address: contactURI,
	})

	if opts.Expiry > 0 {
		expires := sip.ExpiresHeader(opts.Expiry.Seconds())
		req.AppendHeader(&expires)
	}

	return client, req, nil
}

func (inst *ManagedInstance) newRequestClient(transport string, contact sip.Uri) (*sipgo.Client, error) {
	clientOpts := []sipgo.ClientOption{
		sipgo.WithClientNAT(),
		sipgo.WithClientHostname(contact.Host),
		sipgo.WithClientPort(contact.Port),
	}
	if secureSIPTransport(transport) {
		clientOpts = append(clientOpts, withSIPTLSRequests(inst.Config, inst.Port))
	}
	if transport == "udp" && inst.udpListenAddr != "" {
		clientOpts = append(clientOpts, sipgo.WithClientConnectionAddr(inst.udpListenAddr))
	} else if sipProfileSocket(inst.Config) {
		if local := sipProfileClientAddress(transport, resolveBindHost(inst.Config), inst.Port); local != nil {
			clientOpts = append(clientOpts, local)
		}
	}
	return sipgo.NewClient(inst.SIPUA, clientOpts...)
}

func buildOutboundInviteOptions(ctx context.Context, inst *ManagedInstance) (diago.InviteOptions, error) {
	return buildOutboundInviteOptionsForDN(ctx, inst, inst.Config.DN)
}

func buildOutboundInviteOptionsForDN(ctx context.Context, inst *ManagedInstance, sourceDN string) (diago.InviteOptions, error) {
	fromHost := inst.Config.PBXHost
	if inst.registrars != nil {
		endpoint, err := inst.registrars.route(false)
		if err != nil {
			return diago.InviteOptions{}, err
		}
		fromHost = endpoint.host
	}
	return buildInviteOptionsForHost(ctx, inst, sourceDN, fromHost)
}

func buildInviteOptionsForHost(ctx context.Context, inst *ManagedInstance, sourceDN, fromHost string) (diago.InviteOptions, error) {
	identity := strings.TrimSpace(sourceDN)
	if identity == "" {
		if inst.Config.Kind != "trunk" {
			return diago.InviteOptions{}, fmt.Errorf("outbound invite requires DN")
		}
		identity = "Anonymous"
	}

	localHost := inst.sharedSIPHost
	if localHost == "" {
		localHost = resolveExternalHost(ctx, inst.Config, resolveBindHost(inst.Config))
	}
	if err := ctx.Err(); err != nil {
		return diago.InviteOptions{}, err
	}
	fromHost = strings.TrimSpace(fromHost)
	if fromHost == "" {
		fromHost = localHost
	}

	transport := normalizeTransport(inst.Config.PBXTransport)
	contactHost, contactPort := inst.advertisedSIPEndpoint(localHost)
	contactURI := sipContactURI(identity, contactHost, contactPort, transport)

	fromParams := sip.NewParams()
	fromParams.Add("tag", sip.GenerateTagN(16))

	opts := diago.InviteOptions{
		Headers: []sip.Header{
			&sip.FromHeader{
				DisplayName: identity,
				Address: sip.Uri{
					Scheme: sipURIScheme(transport),
					User:   identity,
					Host:   fromHost,
				},
				Params: fromParams,
			},
			&sip.ContactHeader{
				Address: contactURI,
			},
		},
	}
	if transport == "tls" || domain.IsWebSocketTransport(transport) {
		opts.Transport = transport
	}
	if inst.Config.Register && inst.Config.Kind != "trunk" {
		authConfig := inst.Config
		if err := selectRegistrationDN(&authConfig, identity); err != nil {
			return diago.InviteOptions{}, err
		}
		if username, password, ok := resolveRegisterDigestAuth(authConfig); ok {
			opts.Username = username
			opts.Password = password
		}
	}

	return opts, nil
}

func resolveRegisterDigestAuth(config SipInstanceConfig) (string, string, bool) {
	if !config.RegisterAuth {
		return "", "", false
	}

	username := strings.TrimSpace(config.DN)
	if authID := strings.TrimSpace(config.AuthID); authID != "" {
		username = authID
	}

	return username, config.AuthPassword, true
}

func buildRegisterAddressOfRecord(config SipInstanceConfig) (sip.Uri, error) {
	host := strings.TrimSpace(config.PBXHost)
	if host == "" {
		return sip.Uri{}, fmt.Errorf("register requires PBX host")
	}

	aorURI := fmt.Sprintf("%s:%s@%s", sipURIScheme(normalizeTransport(config.PBXTransport)), config.DN, host)
	var aor sip.Uri
	if err := sip.ParseUri(aorURI, &aor); err != nil {
		return sip.Uri{}, fmt.Errorf("failed to parse register address of record: %w", err)
	}

	return aor, nil
}

func (t *managedRegisterTransaction) Register(ctx context.Context) error {
	if err := t.register(ctx); err != nil {
		return err
	}

	if t.opts.OnRegistered != nil {
		t.opts.OnRegistered()
	}
	return nil
}

func (t *managedRegisterTransaction) register(ctx context.Context) error {
	if t.device || ports.SoakFromContext(ctx) != nil {
		expiry, err := t.registerBinding(ctx)
		if err == nil {
			t.expiry = expiry
		}
		return err
	}
	res, err := t.exchangeRegister(ctx, t.origin)
	if err != nil {
		return err
	}

	t.expiry = t.opts.Expiry
	if h := res.GetHeader("Expires"); h != nil {
		val, convErr := strconv.Atoi(h.Value())
		if convErr != nil {
			return fmt.Errorf("failed to parse server Expires value: %w", convErr)
		}
		t.expiry = time.Duration(val) * time.Second
	}

	return nil
}

func (t *managedRegisterTransaction) QualifyLoop(ctx context.Context) error {
	if t.device || ports.SoakFromContext(ctx) != nil {
		return t.maintainSoakBinding(ctx)
	}
	expiry := t.expiry
	retry := t.opts.RetryInterval
	if retry == 0 {
		retry = time.Duration(expiry.Seconds()*0.75) * time.Second
	}
	if retry == 0 {
		retry = 30 * time.Second
	}

	ticker := time.NewTicker(retry)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}

		if err := t.Qualify(ctx); err != nil {
			return err
		}
	}
}

func (t *managedRegisterTransaction) Qualify(ctx context.Context) error {
	t.refreshMu.Lock()
	defer t.refreshMu.Unlock()
	if err := t.refreshCtx.Err(); err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stop := context.AfterFunc(t.refreshCtx, cancel)
	defer stop()
	return t.refreshRegistration(ctx)
}

func (t *managedRegisterTransaction) Unregister(ctx context.Context) error {
	t.stopRefresh()
	t.refreshMu.Lock()
	defer t.refreshMu.Unlock()
	_, err := t.exchangeRegister(ctx, buildUnregisterRequest(t.origin))
	return err
}

func (t *managedRegisterTransaction) exchangeRegister(ctx context.Context, req *sip.Request) (*sip.Response, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if cseq := req.CSeq(); cseq != nil {
		cseq.SeqNo = t.cseq
	}
	res, err := t.doRegisterRequest(ctx, req)
	if err == nil && (!t.device || t.opts.Password != "") && (res.StatusCode == sip.StatusUnauthorized || res.StatusCode == sip.StatusProxyAuthRequired) {
		if err = ctx.Err(); err == nil {
			req = cloneRegisterRequestForRetry(req)
			res, err = t.doRegisterDigestAuth(ctx, req, res)
		}
	}
	if cseq := req.CSeq(); cseq != nil {
		t.cseq = cseq.SeqNo
	}
	if err != nil {
		return nil, fmt.Errorf("register request %q: %w", req.StartLine(), err)
	}
	if res.StatusCode != sip.StatusOK {
		return nil, &diago.RegisterResponseError{RegisterReq: req, RegisterRes: res, Msg: res.StartLine()}
	}
	return res, nil
}

func (t *managedRegisterTransaction) doRegisterRequest(ctx context.Context, req *sip.Request) (*sip.Response, error) {
	tx, err := t.client.TransactionRequest(ctx, req, sipgo.ClientRequestRegisterBuild)
	if err != nil {
		return nil, registerSendFailure(err)
	}
	defer tx.Terminate()

	return t.waitFinalRegisterResponse(ctx, req, tx)
}

func (t *managedRegisterTransaction) doRegisterDigestAuth(ctx context.Context, req *sip.Request, res *sip.Response) (*sip.Response, error) {
	t.authUser = t.opts.Username
	tx, err := t.client.TransactionDigestAuth(ctx, req, res, sipgo.DigestAuth{
		Username: t.opts.Username,
		Password: t.opts.Password,
	})
	if err != nil {
		return nil, registerSendFailure(err)
	}
	defer tx.Terminate()

	return t.waitFinalRegisterResponse(ctx, req, tx)
}

func (t *managedRegisterTransaction) waitFinalRegisterResponse(ctx context.Context, req *sip.Request, tx sip.ClientTransaction) (*sip.Response, error) {
	t.emitRegisterRequest(req, tx)
	for {
		select {
		case res, ok := <-tx.Responses():
			if !ok || res == nil {
				return nil, registerNoFinalResponse(tx.Err())
			}
			if t.device && !matchesDeviceRegister(req, res) {
				return nil, errRegisterOutcomeUnknown
			}
			if t.traceFn != nil && t.instanceID != "" && (t.device || !res.IsProvisional()) {
				t.traceFn(time.Now(), t.instanceID, "received", res, sipTraceWire{socket: res.ReceivedOn()})
			}
			if !res.IsProvisional() {
				return res, nil
			}
		case <-tx.Done():
			return nil, registerNoFinalResponse(tx.Err())
		case <-ctx.Done():
			return nil, registerNoFinalResponse(ctx.Err())
		}
	}
}

func (t *managedRegisterTransaction) emitRegisterRequest(req *sip.Request, tx sip.ClientTransaction) {
	if t.traceFn == nil || t.instanceID == "" {
		return
	}
	var wire sipTraceWire
	if client, ok := tx.(*sip.ClientTx); ok {
		wire.socket = client.SentOn()
	}
	t.traceFn(time.Now(), t.instanceID, "sent", req, wire)
}

func cloneRegisterRequestForRetry(req *sip.Request) *sip.Request {
	retryReq := req.Clone()
	retryReq.RemoveHeader("Via")
	return retryReq
}

func buildUnregisterRequest(origin *sip.Request) *sip.Request {
	req := cloneRegisterRequestForRetry(origin)
	req.RemoveHeader("Expires")
	req.Contact().Params.Add("expires", "0")
	expires := sip.ExpiresHeader(0)
	req.AppendHeader(&expires)
	return req
}

func (t *managedRegisterTransaction) Close() error {
	t.stopRefresh()
	t.refreshMu.Lock()
	defer t.refreshMu.Unlock()
	if t.client != nil {
		return t.client.Close()
	}
	return nil
}

// GetInstance는 instanceID로 ManagedInstance를 조회한다
func (im *InstanceManager) GetInstance(instanceID string) (*ManagedInstance, error) {
	im.mu.Lock()
	defer im.mu.Unlock()

	inst, exists := im.instances[instanceID]
	if !exists {
		return nil, fmt.Errorf("instance not found: %s", instanceID)
	}

	return inst, nil
}

func outboundURI(number, host, port, transport string) string {
	transport = normalizeTransport(transport)
	if port = sipTargetPort(port, transport); port != "" {
		host += ":" + port
	}
	if number != "" {
		host = number + "@" + host
	}
	if isSIPStreamTransport(transport) {
		return sipURIScheme(transport) + ":" + host + ";transport=" + sipURITransport(transport)
	}
	return sipURIScheme(transport) + ":" + host
}

// ResolveTarget는 legacy fallback target을 실제 호출 가능한 SIP URI로 변환한다.
func (im *InstanceManager) ResolveTarget(target string) (string, error) {
	resolved := strings.TrimSpace(target)
	if resolved == "" {
		return "", fmt.Errorf("target is empty")
	}
	scheme, _, found := strings.Cut(resolved, ":")
	if found && (strings.EqualFold(scheme, "sip") || strings.EqualFold(scheme, "sips")) {
		return resolved, nil
	}
	return "", fmt.Errorf("target must use sip: or sips: URI")
}

// ResolveOutboundNumber는 source instance 기준으로 번호를 PBX outbound SIP URI로 변환한다.
func (im *InstanceManager) ResolveOutboundNumber(sourceInstanceID, number string) (string, error) {
	resolvedNumber := strings.TrimSpace(number)
	if resolvedNumber == "" {
		return "", fmt.Errorf("number is empty")
	}

	im.mu.Lock()
	defer im.mu.Unlock()

	sourceInstance, exists := im.instances[sourceInstanceID]
	if !exists {
		return "", fmt.Errorf("instance not found: %s", sourceInstanceID)
	}

	if peerID := sourceInstance.Config.LoopbackPeerID; peerID != "" {
		peer := im.instances[peerID]
		if peer == nil || peer.Port == 0 {
			return "", fmt.Errorf("instance %q loopbackPeerId %q has no allocated endpoint", sourceInstanceID, peerID)
		}
		if strings.ContainsAny(resolvedNumber, "@:[]<>\"\r\n\t ") {
			return "", fmt.Errorf("instance %q loopbackPeerId requires a dialed number, not a SIP URI", sourceInstanceID)
		}
		recipient := sip.Uri{Scheme: "sip", User: resolvedNumber, Host: resolveBindHost(peer.Config), Port: peer.Port}
		return recipient.String(), nil
	}
	if sourceInstance.registrars != nil {
		return sourceInstance.registrars.number(resolvedNumber, false)
	}
	host := strings.TrimSpace(sourceInstance.Config.PBXHost)
	if host == "" {
		return "", fmt.Errorf("outbound number requires PBX host")
	}

	return outboundURI(
		resolvedNumber,
		host,
		strings.TrimSpace(sourceInstance.Config.PBXPort),
		sourceInstance.Config.PBXTransport,
	), nil
}

// Cleanup은 모든 UA를 정리하고 리소스를 해제한다
func (im *InstanceManager) Cleanup() error {
	type cleanupTarget struct {
		instanceID string
		inst       *ManagedInstance
	}

	im.mu.Lock()
	instances := make([]cleanupTarget, 0, len(im.instances))
	for instanceID, inst := range im.instances {
		if inst.registerSlot != nil {
			inst.registerSlot.Stop()
		}
		instances = append(instances, cleanupTarget{instanceID: instanceID, inst: inst})
	}
	cleanupErrorFn := im.cleanupErrorFn
	im.mu.Unlock()

	for _, target := range instances {
		if pair := target.inst.registrars; pair != nil {
			pair.cancel()
		}
	}
	registerTasks := make([]registerCleanupTask, 0)
	for _, target := range instances {
		inst := target.inst
		if pair := inst.registrars; pair != nil {
			registerTasks = pair.cleanup(registerTasks)
		}
		if inst.stopMonitor != nil {
			inst.stopMonitor()
		}
		transactions := inst.registerTxs
		if len(transactions) == 0 && inst.registerTx != nil {
			transactions = []registerTransactionEntry{{dn: strings.TrimSpace(inst.Config.DN), tx: inst.registerTx}}
		}
		for _, entry := range transactions {
			if entry.tx == nil {
				continue
			}
			dn := strings.TrimSpace(entry.dn)
			if dn == "" {
				dn = strings.TrimSpace(inst.Config.DN)
			}
			registerTasks = append(registerTasks, registerCleanupTask{
				instanceID: target.instanceID,
				dn:         dn,
				tx:         entry.tx,
			})
		}
		inst.registerTx = nil
		inst.registerTxs = nil
	}

	cleanupErr := runRegisterCleanupTasks(registerTasks, cleanupErrorFn)

	// 모든 Serve 중지 (context 취소로 정리)
	for _, target := range instances {
		inst := target.inst
		inst.sipInfo.close()
		if inst.cancel != nil {
			inst.cancel()
		}
		if inst.loopback != nil {
			_ = inst.loopback.Close()
		}
		if inst.registrar != nil {
			inst.registrar.close()
		}
	}

	for _, target := range instances {
		inst := target.inst
		if inst.SIPUA != nil {
			_ = inst.SIPUA.Close()
			inst.SIPUA = nil
		}
	}

	im.mu.Lock()
	defer im.mu.Unlock()

	im.instances = make(map[string]*ManagedInstance)
	im.dnToID = make(map[string]string)
	im.tcpTraceOwners = nil
	activeSIPTraceManagers.Delete(im)

	// nextPort 리셋
	im.nextPort = im.basePort

	return cleanupErr
}

type registerCleanupTask struct {
	instanceID string
	dn         string
	tx         registerTransaction
}

func runRegisterCleanupTasks(tasks []registerCleanupTask, cleanupErrorFn cleanupErrorHandler) error {
	if len(tasks) == 0 {
		return nil
	}

	workerCount := unregisterCleanupWorkers
	if workerCount <= 0 {
		workerCount = 1
	}
	if workerCount > len(tasks) {
		workerCount = len(tasks)
	}

	ctx, cancel := context.WithTimeout(context.Background(), unregisterCleanupTimeout)
	defer cancel()

	taskCh := make(chan registerCleanupTask)
	var wg sync.WaitGroup
	var errMu sync.Mutex
	var cleanupErr error

	recordErr := func(task registerCleanupTask, err error) {
		if err == nil {
			return
		}

		wrappedErr := fmt.Errorf("instance %s unregister failed: %w", task.instanceID, err)
		errMu.Lock()
		cleanupErr = errors.Join(cleanupErr, wrappedErr)
		errMu.Unlock()

		if cleanupErrorFn != nil {
			message := fmt.Sprintf("Unregister failed: %v", err)
			if task.dn != "" {
				message = fmt.Sprintf("Unregister failed for DN %s: %v", task.dn, err)
			}
			cleanupErrorFn(task.instanceID, message)
		}
	}

	for i := 0; i < workerCount; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for task := range taskCh {
				recordErr(task, task.tx.Unregister(ctx))
				_ = task.tx.Close()
			}
		}()
	}

	for _, task := range tasks {
		taskCh <- task
	}
	close(taskCh)
	wg.Wait()

	return cleanupErr
}

// Reset은 Cleanup을 호출한 후 내부 상태를 초기화한다
func (im *InstanceManager) Reset() {
	_ = im.Cleanup()
}
