package sip

import (
	"errors"
	"net"
	"strconv"
	"strings"
)

func ClientDialogRouteSet(response *Response) ([]*RouteHeader, error) {
	headers := response.GetHeaders("Record-Route")
	if len(headers) == 0 {
		return nil, nil
	}
	routes := make([]*RouteHeader, 0, len(headers))
	for i := len(headers) - 1; i >= 0; i-- {
		route := &RouteHeader{}
		if h, ok := headers[i].(*RecordRouteHeader); ok {
			route.Address = h.Address
		} else if _, err := ParseAddressValue(headers[i].Value(), &route.Address, nil); err != nil {
			return nil, errors.New("invalid Record-Route address")
		}
		if route.Address.Host == "" || route.Address.Wildcard {
			return nil, errors.New("invalid Record-Route address")
		}
		routes = append(routes, route)
	}
	return routes, nil
}

func ApplyDialogRoute(req *Request, routes []*RouteHeader) {
	if len(routes) == 0 {
		return
	}
	first := &routes[0].Address
	target := req.Recipient
	strict := !first.UriParams.Has("lr")
	if strict {
		req.Recipient = *first.Clone()
		routes = routes[1:]
	}
	port := first.Port
	if port == 0 {
		port = DefaultPort(req.Transport())
	}
	req.SetDestination(net.JoinHostPort(strings.Trim(first.Host, "[]"), strconv.Itoa(port)))
	for _, route := range routes {
		req.AppendHeader(route.Clone())
	}
	if strict {
		req.AppendHeader(&RouteHeader{Address: *target.Clone()})
	}
}
