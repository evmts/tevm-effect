// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// Original fixtures for PORT-4018. Storage is written directly by fixture.ts, so there are no constructors.

contract Proxy {
    address impl; // slot 0

    fallback() external {
        address target = impl;
        assembly {
            calldatacopy(0, 0, calldatasize())
            let ok := delegatecall(gas(), target, 0, calldatasize(), 0, 0)
            returndatacopy(0, 0, returndatasize())
            if iszero(ok) { revert(0, returndatasize()) }
            return(0, returndatasize())
        }
    }
}

contract Token {
    address impl; // slot 0, shared with Proxy
    bool paused; // slot 0
    mapping(address => uint256) balances; // slot 1
    mapping(address => mapping(address => uint256)) allowances; // slot 2
    mapping(address => bool) blocked; // slot 3

    event Moved(address indexed from, address indexed to, uint256 amount);

    function move(address from, address to, uint256 amount) external returns (uint256) {
        require(!paused, "paused");
        require(!blocked[from], "sender blocked");
        if (from != msg.sender) {
            uint256 allowed = allowances[from][msg.sender];
            require(allowed >= amount, "allowance");
            allowances[from][msg.sender] = allowed - amount;
        }
        uint256 have = balances[from];
        require(have >= amount, "balance");
        require(!blocked[to], "recipient blocked");
        balances[from] = have - amount;
        balances[to] += amount;
        emit Moved(from, to, amount);
        return balances[to];
    }
}

contract Pool {
    address tokenA; // slot 0
    address tokenB; // slot 1
    uint256 reserveA; // slot 2
    uint256 reserveB; // slot 3
    address feeSource; // slot 4

    function quote(uint256 amountIn) public view returns (uint256) {
        uint256 fee = Fees(feeSource).feeFor(address(this));
        uint256 net = amountIn * (10000 - fee);
        return (net * reserveB) / (reserveA * 10000 + net);
    }

    function swap(address payer, address to, uint256 amountIn) external returns (uint256 out) {
        out = quote(amountIn);
        Token(tokenA).move(payer, address(this), amountIn);
        Token(tokenB).move(address(this), to, out);
        reserveA += amountIn;
        reserveB -= out;
    }
}

contract Fees {
    mapping(address => uint256) fees; // slot 0

    function feeFor(address pool) external view returns (uint256) {
        return fees[pool];
    }
}

contract Router {
    address impl; // slot 0, shared with Proxy
    mapping(uint256 => address) pools; // slot 1

    function swap(uint256 poolId, address to, uint256 amountIn, uint256 minOut) external returns (uint256 out) {
        address pool = pools[poolId];
        require(pool != address(0), "no pool");
        out = Pool(pool).swap(msg.sender, to, amountIn);
        require(out >= minOut, "slippage");
    }
}

contract Adverse {
    uint256 head; // slot 0
    uint256[] list; // slot 1

    // Every hop depends on the value of the hop before it.
    function chase(uint256 hops) external view returns (uint256 at) {
        at = head;
        for (uint256 i = 0; i < hops; i++) {
            assembly { at := sload(at) }
        }
    }

    function sum() external view returns (uint256 total) {
        for (uint256 i = 0; i < list.length; i++) total += list[i];
    }

    // With unknown state read as zero this burns the whole gas limit.
    function spinUnlessReady() external view returns (uint256) {
        while (head == 0) {}
        return head;
    }
}
