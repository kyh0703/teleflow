package engine

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
)

var listenPacket = net.ListenPacket
var listenStream = net.Listen
var unregisterCleanupTimeout = 5 * time.Second
var unregisterCleanupWorkers = 16

type registerTransaction interface {
	Register(ctx context.Context) error
	Qualify(ctx context.Context) error
	QualifyLoop(ctx context.Context) error
	Unregister(ctx context.Context) error
	Close() error
}

var newRegisterTransaction = func(ctx context.Context, inst *ManagedInstance, recipient sip.Uri, opts diago.RegisterOptions) (registerTransaction, error) {
	return newManagedRegisterTransaction(inst, recipient, opts)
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

	if shouldBindLoopback(config) {
		return "127.0.0.1"
	}

	return "0.0.0.0"
}

func resolveExternalHost(config SipInstanceConfig, bindHost string) string {
	if config.UseCustomLocalEndpoint && strings.TrimSpace(config.LocalIP) != "" {
		return strings.TrimSpace(config.LocalIP)
	}

	if shouldBindLoopback(config) {
		return "127.0.0.1"
	}

	if host := resolveOutboundHost(config.PBXHost, config.PBXPort); host != "" {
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

func resolveOutboundHost(host, port string) string {
	targetHost := strings.TrimSpace(host)
	if targetHost == "" {
		return ""
	}

	targetPort := strings.TrimSpace(port)
	if targetPort == "" {
		targetPort = "5060"
	}

	conn, err := net.Dial("udp", net.JoinHostPort(targetHost, targetPort))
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
	Config      SipInstanceConfig
	UA          *diago.Diago
	SIPUA       *sipgo.UserAgent
	Port        int
	incomingCh  chan *diago.DialogServerSession
	cancel      context.CancelFunc
	registerTx  registerTransaction
	registerTxs []registerTransactionEntry
	traceFn     sipTraceHandler
}

type registerTransactionEntry struct {
	dn string
	tx registerTransaction
}

type sipTraceHandler func(instanceID, direction string, msg sip.Message, rawMessage ...string)
type cleanupErrorHandler func(instanceID, message string)
type loggerFactory func(ctx context.Context, instanceID string) *slog.Logger

type localEndpointKey struct {
	transport string
	bindHost  string
	port      int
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
	cleanupErrorFn cleanupErrorHandler
	loggerFn       loggerFactory
}

// NewInstanceManager는 새로운 InstanceManager를 생성한다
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
func (im *InstanceManager) CreateInstances(graph *ExecutionGraph) error {
	im.mu.Lock()
	defer im.mu.Unlock()

	// 생성된 인스턴스를 추적 (실패 시 정리용)
	var createdInstances []*ManagedInstance
	reservedEndpoints, err := reserveCustomLocalEndpoints(graph)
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

		transport, bindHost, externalHost, err := resolveInstanceEndpoint(chain.Config)
		if err != nil {
			for _, inst := range createdInstances {
				if inst.cancel != nil {
					inst.cancel()
				}
			}
			return fmt.Errorf("invalid endpoint for instance %s: %w", instanceID, err)
		}

		port, err := im.allocatePortForConfig(chain.Config, transport, bindHost, reservedEndpoints, instanceID)
		if err != nil {
			// 실패 시 이미 생성된 인스턴스 정리
			for _, inst := range createdInstances {
				if inst.cancel != nil {
					inst.cancel()
				}
			}
			return fmt.Errorf("failed to allocate port for instance %s: %w", instanceID, err)
		}

		// sipgo UserAgent 생성
		ua, err := sipgo.NewUA()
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

		options := []diago.DiagoOption{
			diago.WithTransport(diago.Transport{
				Transport:      transport,
				BindHost:       bindHost,
				BindPort:       port,
				ExternalHost:   externalHost,
				ExternalPort:   port,
				RewriteContact: true,
			}),
			diago.WithMediaConfig(diago.MediaConfig{
				Codecs: codecs,
			}),
		}
		if logger != nil {
			options = append(options, diago.WithLogger(logger))
		}

		dg := diago.NewDiago(ua, options...)

		// ManagedInstance 생성
		managedInst := &ManagedInstance{
			Config:     chain.Config,
			UA:         dg,
			SIPUA:      ua,
			Port:       port,
			incomingCh: make(chan *diago.DialogServerSession, 4),
			cancel:     nil, // StartServing에서 설정
		}

		im.instances[instanceID] = managedInst
		for _, dn := range dns {
			im.dnToID[dn] = instanceID
		}
		createdInstances = append(createdInstances, managedInst)
	}

	sip.SIPDebug = true
	sip.SIPDebugTracer(im)

	return nil
}

func reserveCustomLocalEndpoints(graph *ExecutionGraph) (map[localEndpointKey]string, error) {
	reserved := make(map[localEndpointKey]string)
	if graph == nil {
		return reserved, nil
	}

	for instanceID, chain := range graph.Instances {
		if chain == nil || !chain.Config.UseCustomLocalEndpoint || chain.Config.LocalPort <= 0 {
			continue
		}

		transport, bindHost, _, err := resolveInstanceEndpoint(chain.Config)
		if err != nil {
			return nil, fmt.Errorf("invalid endpoint for instance %s: %w", instanceID, err)
		}
		key := localEndpointKey{transport: transport, bindHost: bindHost, port: chain.Config.LocalPort}
		if existingID, exists := reserved[key]; exists {
			return nil, fmt.Errorf("configured local endpoint %s:%d/%s already reserved by instance %s", bindHost, chain.Config.LocalPort, transport, existingID)
		}
		reserved[key] = instanceID
	}

	return reserved, nil
}

func resolveInstanceEndpoint(config SipInstanceConfig) (string, string, string, error) {
	transport := normalizeTransport(config.PBXTransport)
	if transport != "udp" && transport != "tcp" {
		return "", "", "", fmt.Errorf("unsupported transport %q", config.PBXTransport)
	}

	bindHost := resolveBindHost(config)
	// When bindHost is "0.0.0.0", diago internally resolves the real outbound
	// interface IP via ResolveInterfacesIP and passes it to sipgo's client as
	// WithClientConnectionAddr(resolvedIP:bindPort). This causes a bind conflict
	// because the wildcard listen socket (0.0.0.0:port) already owns that
	// interface:port combination. Fix: pin BindHost to the actual outbound IP
	// so the listen socket and client transport share the same address.
	externalHost := resolveExternalHost(config, bindHost)
	if bindHost == "0.0.0.0" && externalHost != "" && externalHost != "0.0.0.0" {
		bindHost = externalHost
	}

	return transport, bindHost, externalHost, nil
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
	transport = normalizeTransport(transport)
	if strings.TrimSpace(bindHost) == "" {
		bindHost = "127.0.0.1"
	}

	for i := 0; i < im.maxRetries; i++ {
		port := im.nextPort + (i * 2)
		if _, exists := reserved[localEndpointKey{transport: transport, bindHost: bindHost, port: port}]; exists {
			continue
		}

		// 포트 가용성 테스트
		addr := fmt.Sprintf("%s:%d", bindHost, port)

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
			conn, err := listenPacket("udp", addr)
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
	transport = normalizeTransport(transport)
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
	transport = normalizeTransport(transport)
	if strings.TrimSpace(bindHost) == "" {
		bindHost = "127.0.0.1"
	}

	addr := fmt.Sprintf("%s:%d", bindHost, port)
	switch transport {
	case "tcp":
		ln, err := listenStream("tcp", addr)
		if err != nil {
			return fmt.Errorf("configured local port %d is unavailable: %w", port, err)
		}
		return ln.Close()
	case "udp":
		conn, err := listenPacket("udp", addr)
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
	im.mu.Lock()
	defer im.mu.Unlock()

	for instanceID, inst := range im.instances {
		instCtx, instCancel := context.WithCancel(ctx)
		inst.cancel = instCancel

		if err := inst.UA.ServeBackground(instCtx, func(inDialog *diago.DialogServerSession) {
			forwardIncomingDialog(instCtx, inst.incomingCh, inDialog)
		}); err != nil {
			inst.cancel = nil
			instCancel()
			return fmt.Errorf("instance %s failed to start listener: %w", instanceID, err)
		}
	}

	return nil
}

func forwardIncomingDialog(serveCtx context.Context, incomingCh chan<- *diago.DialogServerSession, inDialog *diago.DialogServerSession) {
	if inDialog == nil {
		return
	}

	dialogCtx := inDialog.Context()
	if dialogCtx == nil {
		return
	}

	select {
	case incomingCh <- inDialog:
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

func (im *InstanceManager) SIPTraceRead(_ string, laddr string, _ string, sipmsg []byte) {
	im.handleSIPTrace("received", laddr, sipmsg)
}

func (im *InstanceManager) SIPTraceWrite(_ string, laddr string, _ string, sipmsg []byte) {
	im.handleSIPTrace("sent", laddr, sipmsg)
}

func (im *InstanceManager) handleSIPTrace(direction string, laddr string, sipmsg []byte) {
	instanceID, traceFn := im.resolveTraceTarget(laddr)
	if instanceID == "" || traceFn == nil {
		return
	}

	msg, err := sip.ParseMessage(sipmsg)
	if err != nil || !isTraceableCallMessage(msg) {
		return
	}

	traceFn(instanceID, direction, msg, string(sipmsg))
}

func (im *InstanceManager) resolveTraceTarget(laddr string) (string, sipTraceHandler) {
	port, err := parseTracePort(laddr)
	if err != nil {
		return "", nil
	}

	im.mu.Lock()
	defer im.mu.Unlock()

	for instanceID, inst := range im.instances {
		if inst.Port == port {
			return instanceID, im.traceFn
		}
	}

	return "", nil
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

	transport := normalizeTransport(config.PBXTransport)
	if transport != "udp" && transport != "tcp" {
		return sip.Uri{}, diago.RegisterOptions{}, fmt.Errorf("register transport %s is not supported yet", config.PBXTransport)
	}

	host := strings.TrimSpace(config.PBXHost)
	if host == "" {
		return sip.Uri{}, diago.RegisterOptions{}, fmt.Errorf("register requires PBX host")
	}

	port := strings.TrimSpace(config.PBXPort)
	targetHost := host
	if port != "" {
		targetHost = fmt.Sprintf("%s:%s", host, port)
	}

	var recipient sip.Uri
	if err := sip.ParseUri(fmt.Sprintf("sip:%s", targetHost), &recipient); err != nil {
		return sip.Uri{}, diago.RegisterOptions{}, fmt.Errorf("failed to parse register recipient: %w", err)
	}
	if transport == "tcp" {
		if recipient.UriParams == nil {
			recipient.UriParams = sip.NewParams()
		}
		recipient.UriParams.Add("transport", "tcp")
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

func (im *InstanceManager) StartRegistration(ctx context.Context, instanceID string, keepAlive bool) (<-chan error, error) {
	inst, err := im.GetInstance(instanceID)
	if err != nil {
		return nil, err
	}
	if !inst.Config.Register {
		return nil, nil
	}

	recipient, opts, err := buildRegisterRecipient(inst.Config)
	if err != nil {
		return nil, err
	}

	im.mu.Lock()
	inst.traceFn = im.traceFn
	im.mu.Unlock()

	tx, err := newRegisterTransaction(ctx, inst, recipient, opts)
	if err != nil {
		return nil, fmt.Errorf("failed to create register transaction: %w", err)
	}
	if err := tx.Register(ctx); err != nil {
		return nil, fmt.Errorf("initial register failed: %w", err)
	}

	im.mu.Lock()
	inst.registerTx = tx
	inst.registerTxs = append(inst.registerTxs, registerTransactionEntry{dn: inst.Config.DN, tx: tx})
	im.mu.Unlock()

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

func (im *InstanceManager) StartPoolRegistrationTx(ctx context.Context, instanceID string, dn string) (registerTransaction, error) {
	inst, err := im.GetInstance(instanceID)
	if err != nil {
		return nil, err
	}
	if !inst.Config.Register {
		return nil, nil
	}

	poolConfig := inst.Config
	poolConfig.DN = dn
	poolConfig.RegisterAuth = false
	poolConfig.AuthID = ""
	poolConfig.AuthPassword = ""

	recipient, opts, err := buildRegisterRecipient(poolConfig)
	if err != nil {
		return nil, err
	}

	im.mu.Lock()
	inst.traceFn = im.traceFn
	im.mu.Unlock()

	virtualInst := *inst
	virtualInst.Config = poolConfig
	tx, err := newRegisterTransaction(ctx, &virtualInst, recipient, opts)
	if err != nil {
		return nil, fmt.Errorf("failed to create register transaction: %w", err)
	}
	if err := tx.Register(ctx); err != nil {
		_ = tx.Close()
		return nil, fmt.Errorf("initial register failed: %w", err)
	}

	im.mu.Lock()
	if inst.registerTx == nil {
		inst.registerTx = tx
	}
	inst.registerTxs = append(inst.registerTxs, registerTransactionEntry{dn: dn, tx: tx})
	im.mu.Unlock()

	return tx, nil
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
	instanceID string
	traceFn    sipTraceHandler
	opts       diago.RegisterOptions
	origin     *sip.Request
	client     *sipgo.Client
	log        *slog.Logger
	expiry     time.Duration
}

func newManagedRegisterTransaction(inst *ManagedInstance, recipient sip.Uri, opts diago.RegisterOptions) (registerTransaction, error) {
	client, req, err := buildRegisterClientRequest(inst, recipient, opts)
	if err != nil {
		return nil, err
	}

	logger := slog.Default()
	return &managedRegisterTransaction{
		instanceID: inst.Config.ID,
		traceFn:    inst.traceFn,
		opts:       opts,
		origin:     req,
		client:     client,
		log:        logger.With("caller", "Register"),
	}, nil
}

func buildRegisterClientRequest(inst *ManagedInstance, recipient sip.Uri, opts diago.RegisterOptions) (*sipgo.Client, *sip.Request, error) {
	contactHost := resolveExternalHost(inst.Config, resolveBindHost(inst.Config))
	clientOpts := []sipgo.ClientOption{
		sipgo.WithClientNAT(),
		sipgo.WithClientHostname(contactHost),
		sipgo.WithClientPort(inst.Port),
	}

	client, err := sipgo.NewClient(inst.SIPUA, clientOpts...)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to create register client: %w", err)
	}

	aor, err := buildRegisterAddressOfRecord(inst.Config)
	if err != nil {
		_ = client.Close()
		return nil, nil, err
	}

	contactURI := sip.Uri{
		Scheme: "sip",
		User:   inst.Config.DN,
		Host:   contactHost,
		Port:   inst.Port,
	}
	if normalizeTransport(inst.Config.PBXTransport) == "tcp" {
		contactURI.UriParams = sip.NewParams()
		contactURI.UriParams.Add("transport", "tcp")
	}

	fromParams := sip.NewParams()
	fromParams.Add("tag", sip.GenerateTagN(16))

	req := sip.NewRequest(sip.REGISTER, recipient)
	req.SetTransport(strings.ToUpper(normalizeTransport(inst.Config.PBXTransport)))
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

func buildOutboundInviteOptions(inst *ManagedInstance) (diago.InviteOptions, error) {
	return buildOutboundInviteOptionsForDN(inst, inst.Config.DN)
}

func buildOutboundInviteOptionsForDN(inst *ManagedInstance, sourceDN string) (diago.InviteOptions, error) {
	identity := strings.TrimSpace(sourceDN)
	if identity == "" {
		if inst.Config.Kind != "trunk" {
			return diago.InviteOptions{}, fmt.Errorf("outbound invite requires DN")
		}
		identity = "Anonymous"
	}

	fromHost := strings.TrimSpace(inst.Config.PBXHost)
	if fromHost == "" {
		fromHost = resolveExternalHost(inst.Config, resolveBindHost(inst.Config))
	}

	contactURI := sip.Uri{
		Scheme: "sip",
		User:   identity,
		Host:   resolveExternalHost(inst.Config, resolveBindHost(inst.Config)),
		Port:   inst.Port,
	}
	if normalizeTransport(inst.Config.PBXTransport) == "tcp" {
		contactURI.UriParams = sip.NewParams()
		contactURI.UriParams.Add("transport", "tcp")
	}

	fromParams := sip.NewParams()
	fromParams.Add("tag", sip.GenerateTagN(16))

	opts := diago.InviteOptions{
		Headers: []sip.Header{
			&sip.FromHeader{
				DisplayName: identity,
				Address: sip.Uri{
					Scheme: "sip",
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
	if inst.Config.Register && inst.Config.Kind != "trunk" {
		authConfig := inst.Config
		authConfig.DN = identity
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

	aorURI := fmt.Sprintf("sip:%s@%s", config.DN, host)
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
	res, err := t.doRegisterRequest(ctx, t.origin)
	if err != nil {
		return fmt.Errorf("fail to create transaction req=%q: %w", t.origin.StartLine(), err)
	}

	if err := t.handleResponse(ctx, t.origin, res); err != nil {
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
	req := cloneRegisterRequestForRetry(t.origin)
	res, err := t.doRegisterRequest(ctx, req)
	if err != nil {
		return fmt.Errorf("fail to get response req=%q : %w", req.StartLine(), err)
	}
	return t.handleResponse(ctx, req, res)
}

func (t *managedRegisterTransaction) Unregister(ctx context.Context) error {
	req := buildUnregisterRequest(t.origin)

	res, err := t.doRegisterRequest(ctx, req)
	if err != nil {
		return fmt.Errorf("fail to get response req=%q : %w", req.StartLine(), err)
	}

	return t.handleResponse(ctx, req, res)
}

func (t *managedRegisterTransaction) handleResponse(ctx context.Context, req *sip.Request, res *sip.Response) error {
	if res.StatusCode == sip.StatusUnauthorized || res.StatusCode == sip.StatusProxyAuthRequired {
		authReq := cloneRegisterRequestForRetry(req)
		authRes, err := t.doRegisterDigestAuth(ctx, authReq, res)
		if err != nil {
			return fmt.Errorf("fail to get response req=%q : %w", authReq.StartLine(), err)
		}
		res = authRes
	}

	if res.StatusCode != 200 {
		return fmt.Errorf("%s", res.StartLine())
	}

	return nil
}

func (t *managedRegisterTransaction) doRegisterRequest(ctx context.Context, req *sip.Request) (*sip.Response, error) {
	tx, err := t.client.TransactionRequest(ctx, req, sipgo.ClientRequestRegisterBuild)
	if err != nil {
		return nil, err
	}
	defer tx.Terminate()

	t.emitTrace("sent", req)
	return t.waitFinalRegisterResponse(ctx, tx)
}

func (t *managedRegisterTransaction) doRegisterDigestAuth(ctx context.Context, req *sip.Request, res *sip.Response) (*sip.Response, error) {
	tx, err := t.client.TransactionDigestAuth(ctx, req, res, sipgo.DigestAuth{
		Username: t.opts.Username,
		Password: t.opts.Password,
	})
	if err != nil {
		return nil, err
	}
	defer tx.Terminate()

	t.emitTrace("sent", req)
	return t.waitFinalRegisterResponse(ctx, tx)
}

func (t *managedRegisterTransaction) waitFinalRegisterResponse(ctx context.Context, tx sip.ClientTransaction) (*sip.Response, error) {
	for {
		select {
		case res, ok := <-tx.Responses():
			if !ok {
				if err := tx.Err(); err != nil {
					return nil, err
				}
				return nil, fmt.Errorf("register transaction closed without final response")
			}
			if res.IsProvisional() {
				continue
			}
			t.emitTrace("received", res)
			return res, nil
		case <-tx.Done():
			return nil, tx.Err()
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func (t *managedRegisterTransaction) emitTrace(direction string, msg sip.Message) {
	if t.traceFn == nil || t.instanceID == "" || msg == nil {
		return
	}

	t.traceFn(t.instanceID, direction, msg)
}

func cloneRegisterRequestForRetry(req *sip.Request) *sip.Request {
	retryReq := req.Clone()
	retryReq.RemoveHeader("Via")
	return retryReq
}

func buildUnregisterRequest(origin *sip.Request) *sip.Request {
	req := cloneRegisterRequestForRetry(origin)
	req.RemoveHeader("Expires")
	req.RemoveHeader("Contact")
	req.AppendHeader(sip.NewHeader("Contact", "*"))
	expires := sip.ExpiresHeader(0)
	req.AppendHeader(&expires)
	return req
}

func (t *managedRegisterTransaction) Close() error {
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
	targetHost := host
	if port != "" {
		targetHost = fmt.Sprintf("%s:%s", host, port)
	}

	uri := fmt.Sprintf("sip:%s@%s", number, targetHost)
	if normalizeTransport(transport) == "tcp" {
		uri += ";transport=tcp"
	}
	return uri
}

// ResolveTarget는 legacy fallback target을 실제 호출 가능한 SIP URI로 변환한다.
func (im *InstanceManager) ResolveTarget(target string) (string, error) {
	resolved := strings.TrimSpace(target)
	if resolved == "" {
		return "", fmt.Errorf("target is empty")
	}
	if strings.HasPrefix(resolved, "sip:") {
		return resolved, nil
	}

	return "", fmt.Errorf("target must use sip: URI")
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
		instances = append(instances, cleanupTarget{instanceID: instanceID, inst: inst})
	}
	cleanupErrorFn := im.cleanupErrorFn
	im.mu.Unlock()

	registerTasks := make([]registerCleanupTask, 0)
	for _, target := range instances {
		inst := target.inst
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
		if inst.cancel != nil {
			inst.cancel()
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
	sip.SIPDebugTracer(nil)
	sip.SIPDebug = false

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
